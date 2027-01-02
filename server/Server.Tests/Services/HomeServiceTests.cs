using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Tests.Security;

namespace SeedsBank.Server.Tests.Services;

public class HomeServiceTests
{
    private static async Task AddLogAsync(TestServices s, int fieldId, DateTime workDate, double hours = 6)
    {
        var worker = new Worker { Name = "Secret Worker", HourlyRate = 4321.75, CreatedAt = DateTime.UtcNow };
        s.Db.Workers.Add(worker);
        await s.Db.SaveChangesAsync();
        s.Db.FieldWorkLogs.Add(new FieldWorkLog
        {
            FieldId = fieldId, WorkerId = worker.Id, WorkDate = workDate, HoursWorked = hours,
            HourlyRateAtEntry = 99, CreatedAt = workDate,
        });
        await s.Db.SaveChangesAsync();
    }

    [Fact]
    public async Task B_sees_exactly_their_two_projects_with_correct_counts()
    {
        var t = await TwoUsers.CreateAsync();

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        Assert.Equal(2, home.ProjectCount);
        Assert.Equal(3, home.PlantCount);
        Assert.Equal(new[] { TwoUsers.ProjectB, TwoUsers.ProjectB2 }, home.Projects.Select(p => p.ProjectId).OrderBy(x => x));
        var pB = home.Projects.Single(p => p.ProjectId == TwoUsers.ProjectB);
        var pB2 = home.Projects.Single(p => p.ProjectId == TwoUsers.ProjectB2);
        Assert.Equal(2, pB.PlantCount);
        Assert.Equal(1, pB2.PlantCount);
        Assert.Equal(1, pB.LineCount);
        Assert.Equal(1, pB2.LineCount);
        Assert.Equal(await t.S.Db.Populations.CountAsync(p => p.ProjectId == TwoUsers.ProjectB), pB.PopulationCount);
        Assert.Equal("Tomatoes", pB.ProjectName);
        Assert.Equal("Vegetable", pB.PlantType);
    }

    [Fact]
    public async Task A_data_never_appears_anywhere_in_Bs_payload()
    {
        var t = await TwoUsers.CreateAsync();
        await AddLogAsync(t.S, t.AFieldId, DateTime.UtcNow.Date.AddDays(1));
        await AddLogAsync(t.S, t.BFieldId, DateTime.UtcNow.Date);

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);
        var json = JsonSerializer.Serialize(home);

        foreach (var secret in new[] { TwoUsers.SecretTag, "Secret field of A", "Roma A", "Empty A", TwoUsers.ProjectA, "Secret Worker", "4321.75" })
        {
            Assert.DoesNotContain(secret, json);
        }
        Assert.Contains("Field of B", json);
        Assert.All(home.RecentActivity, a => Assert.NotEqual(TwoUsers.ProjectA, a.ProjectId));
    }

    [Fact]
    public async Task Field_logs_carry_no_worker_or_rate()
    {
        var t = await TwoUsers.CreateAsync();
        await AddLogAsync(t.S, t.BFieldId, DateTime.UtcNow.Date.AddDays(1), hours: 6);

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        var log = home.RecentActivity.Single(a => a.Type == "fieldLog");
        Assert.Equal("Field of B", log.FieldName);
        Assert.Equal(t.BFieldId, log.FieldId);
        Assert.Equal(6, log.HoursWorked);
        Assert.Equal(TwoUsers.ProjectB, log.ProjectId);
        var json = JsonSerializer.Serialize(log);
        Assert.DoesNotContain("Worker", json, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Rate", json, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task A_user_with_no_projects_gets_zeros()
    {
        var t = await TwoUsers.CreateAsync();

        var home = await t.S.Home.GetSummaryAsync("nobody");

        Assert.Equal(0, home.ProjectCount);
        Assert.Equal(0, home.PlantCount);
        Assert.Empty(home.Projects);
        Assert.Empty(home.RecentActivity);
    }

    [Fact]
    public async Task The_most_recently_touched_project_is_first()
    {
        var t = await TwoUsers.CreateAsync();
        var older = await t.S.Db.Projects.SingleAsync(p => p.ProjectId == TwoUsers.ProjectB);
        var newer = await t.S.Db.Projects.SingleAsync(p => p.ProjectId == TwoUsers.ProjectB2);
        older.LastUpdate = new DateTime(2026, 1, 1);
        newer.LastUpdate = new DateTime(2026, 6, 1);
        await t.S.Db.SaveChangesAsync();

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        Assert.Equal(new[] { TwoUsers.ProjectB2, TwoUsers.ProjectB }, home.Projects.Select(p => p.ProjectId));
        Assert.Equal(new DateTime(2026, 6, 1), home.Projects[0].UpdatedAt);

        // Touch the other one and the order flips.
        older.LastUpdate = new DateTime(2026, 9, 1);
        await t.S.Db.SaveChangesAsync();
        home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);
        Assert.Equal(TwoUsers.ProjectB, home.Projects[0].ProjectId);
    }

    [Fact]
    public async Task More_than_twelve_projects_gives_twelve_rows_and_the_true_totals()
    {
        var s = TestServices.Create();
        for (var i = 0; i < 14; i++)
        {
            await s.ProjectAsync("u1", $"p{i:00}");
            await s.FounderAsync($"p{i:00}");
            if (i == 13) await s.FounderAsync($"p{i:00}");
        }

        var home = await s.Home.GetSummaryAsync("u1");

        Assert.Equal(14, home.ProjectCount);
        Assert.Equal(15, home.PlantCount);
        Assert.Equal(12, home.Projects.Count);
        Assert.Equal(12, home.Projects.Select(p => p.ProjectId).Distinct().Count());
        Assert.All(home.Projects, p => Assert.True(p.PlantCount >= 1));
    }

    [Fact]
    public async Task More_than_ten_activities_gives_a_merged_feed_of_ten_newest_first()
    {
        var t = await TwoUsers.CreateAsync();
        var plants = await t.S.Db.ProjectItems.Where(i => i.ProjectId != TwoUsers.ProjectA).ToListAsync();
        var baseTime = new DateTime(2026, 5, 1, 12, 0, 0);
        // Plants at day 1..3, populations pushed to days 10 and 11, logs on days 20..30.
        for (var i = 0; i < plants.Count; i++) plants[i].CreatedAt = baseTime.AddDays(i + 1);
        var populations = await t.S.Db.Populations.Where(p => p.ProjectId != TwoUsers.ProjectA).ToListAsync();
        foreach (var p in populations) p.CreatedAt = baseTime.AddDays(10);
        await t.S.Db.SaveChangesAsync();
        for (var d = 0; d < 11; d++) await AddLogAsync(t.S, t.BFieldId, baseTime.AddDays(20 + d));

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        Assert.Equal(10, home.RecentActivity.Count);
        Assert.Equal(home.RecentActivity.OrderByDescending(a => a.At).Select(a => a.At), home.RecentActivity.Select(a => a.At));
        // 11 logs outrank everything older, so the feed is the ten newest logs.
        Assert.All(home.RecentActivity, a => Assert.Equal("fieldLog", a.Type));
        Assert.Equal(baseTime.AddDays(30), home.RecentActivity[0].At);
        Assert.Equal(baseTime.AddDays(21), home.RecentActivity[9].At);
    }

    [Fact]
    public async Task Plants_saved_at_the_same_moment_are_listed_by_tag_newest_first()
    {
        var t = await TwoUsers.CreateAsync();
        var same = new DateTime(2026, 5, 1, 12, 0, 0);
        var plants = await t.S.Db.ProjectItems.Where(i => i.ProjectId != TwoUsers.ProjectA).ToListAsync();
        Assert.True(plants.Count >= 2, "the fixture should give B at least two plants");
        // Tags run opposite to the plant ids, so ordering by id alone gives the wrong order.
        var byId = plants.OrderBy(i => i.PlantId, StringComparer.Ordinal).ToList();
        for (var k = 0; k < byId.Count; k++)
        {
            byId[k].CreatedAt = same;
            byId[k].Tag = $"TIE-{byId.Count - k:D2}";
        }
        await t.S.Db.SaveChangesAsync();

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        var tags = home.RecentActivity.Where(a => a.Type == "plant").Select(a => a.Tag!).ToList();
        Assert.Equal(tags.OrderByDescending(x => x, StringComparer.Ordinal).ToList(), tags);
    }

    [Fact]
    public async Task The_feed_merges_plants_populations_and_logs_by_time()
    {
        var t = await TwoUsers.CreateAsync();
        var baseTime = new DateTime(2026, 5, 1, 12, 0, 0);
        foreach (var i in await t.S.Db.ProjectItems.Where(i => i.ProjectId != TwoUsers.ProjectA).ToListAsync()) i.CreatedAt = baseTime.AddDays(1);
        foreach (var p in await t.S.Db.Populations.Where(p => p.ProjectId != TwoUsers.ProjectA).ToListAsync()) p.CreatedAt = baseTime.AddDays(3);
        await t.S.Db.SaveChangesAsync();
        await AddLogAsync(t.S, t.BFieldId, baseTime.AddDays(2));

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        var first = home.RecentActivity.Select(a => a.Type).Distinct().ToList();
        Assert.Equal(new[] { "population", "fieldLog", "plant" }, first);
        var plant = home.RecentActivity.First(a => a.Type == "plant");
        Assert.False(string.IsNullOrEmpty(plant.Tag));
        Assert.False(string.IsNullOrEmpty(plant.LineName));
        Assert.Equal("Tomatoes", plant.ProjectName);
    }

    [Fact]
    public async Task A_founders_only_line_without_plants_is_not_counted()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");

        var empty = await s.Home.GetSummaryAsync("u1");
        Assert.Equal(0, empty.Projects[0].LineCount);

        await s.FounderAsync("p1");
        var withPlant = await s.Home.GetSummaryAsync("u1");
        Assert.Equal(1, withPlant.Projects[0].LineCount);

        await s.Lines.CreateLineAsync("p1", new CreateLineRequest { Name = "Named no plants yet" });
        var withNamed = await s.Home.GetSummaryAsync("u1");
        Assert.Equal(2, withNamed.Projects[0].LineCount);
    }

    [Fact]
    public async Task An_admin_user_gets_only_their_own_data()
    {
        var t = await TwoUsers.CreateAsync();
        await t.S.Projects.CreateProjectAsync("admin-1", new CreateProjectRequest { ProjectId = "pAdmin", ProjectName = "Admin crop", PlantType = "Vegetable" });

        var home = await t.S.Home.GetSummaryAsync("admin-1");

        Assert.Equal(1, home.ProjectCount);
        Assert.Equal(0, home.PlantCount);
        Assert.Equal("pAdmin", Assert.Single(home.Projects).ProjectId);
        Assert.Empty(home.RecentActivity);
    }

    // Cross-link states the services never create; seeded straight into the context.
    private static async Task<(int PopulationId, int LineId)> AFounderPopulationAsync(TwoUsers t) =>
        await t.S.Db.Populations.Where(p => p.ProjectId == TwoUsers.ProjectA && p.Line.Name == "Roma A")
            .Select(p => new ValueTuple<int, int>(p.Id, p.LineId)).FirstAsync();

    private static void AssertNothingOfA(HomeSummaryDto home)
    {
        var json = JsonSerializer.Serialize(home);
        foreach (var secret in new[] { TwoUsers.SecretTag, "Secret field of A", "Roma A", "Empty A", TwoUsers.ProjectA })
        {
            Assert.DoesNotContain(secret, json);
        }
    }

    [Fact]
    public async Task A_plant_of_B_linked_to_As_population_or_line_does_not_leak_it()
    {
        var t = await TwoUsers.CreateAsync();
        var (aPopulation, _) = await AFounderPopulationAsync(t);
        var plant = await t.S.Db.ProjectItems.FirstAsync(i => i.ProjectId == TwoUsers.ProjectB);
        plant.PopulationId = aPopulation;
        plant.CreatedAt = DateTime.UtcNow.AddDays(1);
        await t.S.Db.SaveChangesAsync();

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        AssertNothingOfA(home);
        Assert.Equal(3, home.PlantCount);
        Assert.Equal(2, home.Projects.Single(p => p.ProjectId == TwoUsers.ProjectB).PlantCount);
        Assert.DoesNotContain(home.RecentActivity, a => a.Type == "plant" && a.Tag == plant.Tag && a.ProjectId == TwoUsers.ProjectB && a.LineName is not null);
    }

    [Fact]
    public async Task A_population_of_B_whose_line_is_As_does_not_leak_the_line()
    {
        var t = await TwoUsers.CreateAsync();
        var (_, aLine) = await AFounderPopulationAsync(t);
        var population = await t.S.Db.Populations.FirstAsync(p => p.ProjectId == TwoUsers.ProjectB);
        population.LineId = aLine;
        population.CreatedAt = DateTime.UtcNow.AddDays(1);
        await t.S.Db.SaveChangesAsync();

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        AssertNothingOfA(home);
        Assert.Equal(1, home.Projects.Single(p => p.ProjectId == TwoUsers.ProjectB).PopulationCount);
        Assert.Equal(3, home.PlantCount);
    }

    [Fact]
    public async Task Field_logs_of_B_are_listed_and_a_field_pointing_at_A_adds_nothing()
    {
        var t = await TwoUsers.CreateAsync();
        var secondB = await TwoUsers.AddFieldAsync(t.S, TwoUsers.ProjectB, "Second field of B");
        await AddLogAsync(t.S, t.BFieldId, DateTime.UtcNow.Date.AddDays(1), hours: 3);
        await AddLogAsync(t.S, secondB, DateTime.UtcNow.Date.AddDays(2), hours: 4);
        await AddLogAsync(t.S, t.AFieldId, DateTime.UtcNow.Date.AddDays(3), hours: 5);

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        AssertNothingOfA(home);
        var logs = home.RecentActivity.Where(a => a.Type == "fieldLog").ToList();
        Assert.Equal(new[] { "Second field of B", "Field of B" }, logs.Select(l => l.FieldName));
        Assert.All(logs, l => Assert.Equal(TwoUsers.ProjectB, l.ProjectId));
        Assert.Equal(3, home.PlantCount);
    }

    [Fact]
    public async Task A_plant_from_another_project_on_Bs_founders_line_does_not_flip_the_count()
    {
        var t = await TwoUsers.CreateAsync();
        // pB2's own plant is removed; a plant of A's project is pointed at pB2's founders
        // population instead. The founders line must still count as empty.
        var bPlant = await t.S.Db.ProjectItems.SingleAsync(i => i.ProjectId == TwoUsers.ProjectB2);
        var bPopulationId = bPlant.PopulationId;
        // Remove B2's own plant so only the cross-linked A plant touches its founders line.
        t.S.Db.ProjectItems.Remove(bPlant);
        var aPlant = await t.S.Db.ProjectItems.FirstAsync(i => i.ProjectId == TwoUsers.ProjectA);
        aPlant.PopulationId = bPopulationId;
        await t.S.Db.SaveChangesAsync();

        var home = await t.S.Home.GetSummaryAsync(TwoUsers.UserB);

        AssertNothingOfA(home);
        var pB2 = home.Projects.Single(p => p.ProjectId == TwoUsers.ProjectB2);
        Assert.Equal(0, pB2.PlantCount);
        Assert.Equal(0, pB2.LineCount);
        Assert.Equal(2, home.PlantCount);
    }

    private static async Task<AiRun> AddAiRunAsync(TestServices s, string project, string user, string status, int minutesAgo = 5, int? population = null, string kind = AiRunKinds.Score)
    {
        var at = DateTime.UtcNow.AddMinutes(-minutesAgo);
        var run = new AiRun
        {
            Id = Guid.NewGuid(), ProjectId = project, UserId = user, Kind = kind, Status = status, TotalItems = 5, DoneItems = 3, SkippedItems = 1, FailedItems = 1,
            PopulationId = population ?? await s.Db.Populations.Where(p => p.ProjectId == project).Select(p => p.Id).FirstAsync(),
            QueuedAt = at, FinishedAt = AiRunStatuses.IsActive(status) ? null : at,
        };
        s.Db.AiRuns.Add(run);
        await s.Db.SaveChangesAsync();
        return run;
    }

    [Fact]
    public async Task Ai_runs_are_only_the_callers_own_in_a_project_they_own()
    {
        var t = await TwoUsers.CreateAsync();
        await AddAiRunAsync(t.S, TwoUsers.ProjectA, TwoUsers.UserA, AiRunStatuses.Done);
        // A run that names B but sits in A's project, and one in B's project that names A: neither is B's to see.
        await AddAiRunAsync(t.S, TwoUsers.ProjectA, TwoUsers.UserB, AiRunStatuses.Failed, minutesAgo: 1);
        await AddAiRunAsync(t.S, TwoUsers.ProjectB2, TwoUsers.UserA, AiRunStatuses.Done);
        var own = await AddAiRunAsync(t.S, TwoUsers.ProjectB, TwoUsers.UserB, AiRunStatuses.DoneWithErrors);

        var run = Assert.Single((await t.S.Home.GetSummaryAsync(TwoUsers.UserB)).AiRuns);

        Assert.Equal(own.Id, run.RunId);
        Assert.Equal((5, 4, 1), (run.Total, run.Scored, run.Failed));
        Assert.Equal(("Tomatoes", own.PopulationId), (run.ProjectName, (int?)run.PopulationId));
        Assert.Empty((await t.S.Home.GetSummaryAsync("someone-else")).AiRuns);
    }

    [Fact]
    public async Task Ai_runs_show_only_the_newest_of_a_population_and_never_one_that_is_going_or_stopped()
    {
        var t = await TwoUsers.CreateAsync();
        async Task<List<HomeAiRunDto>> RunsAsync() => (await t.S.Home.GetSummaryAsync(TwoUsers.UserB)).AiRuns;

        await AddAiRunAsync(t.S, TwoUsers.ProjectB, TwoUsers.UserB, AiRunStatuses.AwaitingApproval, minutesAgo: 50, kind: AiRunKinds.Propose);
        Assert.Equal(AiRunStatuses.AwaitingApproval, Assert.Single(await RunsAsync()).Status);
        await AddAiRunAsync(t.S, TwoUsers.ProjectB, TwoUsers.UserB, AiRunStatuses.Failed, minutesAgo: 40);
        Assert.Equal(AiRunStatuses.Failed, Assert.Single(await RunsAsync()).Status);
        await AddAiRunAsync(t.S, TwoUsers.ProjectB, TwoUsers.UserB, AiRunStatuses.Running, minutesAgo: 30);
        Assert.Empty(await RunsAsync());
        await AddAiRunAsync(t.S, TwoUsers.ProjectB, TwoUsers.UserB, AiRunStatuses.Cancelled, minutesAgo: 20);
        Assert.Empty(await RunsAsync());
    }

    [Fact]
    public async Task An_old_ai_result_leaves_home_but_a_run_waiting_for_approval_stays_and_comes_first()
    {
        var t = await TwoUsers.CreateAsync();
        const int old = 31 * 24 * 60;
        var waiting = await AddAiRunAsync(t.S, TwoUsers.ProjectB, TwoUsers.UserB, AiRunStatuses.AwaitingApproval, old, kind: AiRunKinds.Propose);
        var done = await AddAiRunAsync(t.S, TwoUsers.ProjectB2, TwoUsers.UserB, AiRunStatuses.Done);
        Assert.Equal([waiting.Id, done.Id], (await t.S.Home.GetSummaryAsync(TwoUsers.UserB)).AiRuns.Select(r => r.RunId));

        done.FinishedAt = done.QueuedAt = DateTime.UtcNow.AddMinutes(-old);
        await t.S.Db.SaveChangesAsync();
        Assert.Equal([waiting.Id], (await t.S.Home.GetSummaryAsync(TwoUsers.UserB)).AiRuns.Select(r => r.RunId));
    }
}
