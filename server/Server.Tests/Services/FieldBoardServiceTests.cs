using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Services;

public class FieldBoardServiceTests
{
    private static readonly DateTime Today = new(2026, 6, 14);
    private const string Square = "[{\"X\":0,\"Y\":0},{\"X\":10,\"Y\":0},{\"X\":10,\"Y\":10},{\"X\":0,\"Y\":10}]";

    private static async Task<Field> AddField(TestServices s, string projectId, string name, Field? parent = null,
        string? status = null, DateTime? sowing = null, DateTime? harvest = null, string? variety = null,
        bool planted = true, DateTime? createdAt = null)
    {
        var field = new Field
        {
            ProjectId = projectId,
            Name = name,
            VerticesJson = Square,
            ParentFieldId = parent?.Id,
            PlantSpacing = planted ? 0.5 : null,
            RowSpacing = planted ? 1 : null,
            Status = status,
            SowingDate = sowing,
            HarvestDate = harvest,
            Variety = variety,
            CreatedAt = createdAt ?? DateTime.UtcNow,
        };
        s.Db.Fields.Add(field);
        await s.Db.SaveChangesAsync();
        return field;
    }

    private static async Task<Worker> AddWorker(TestServices s, string name = "Dana")
    {
        var worker = new Worker { Name = name, HourlyRate = 18, CreatedAt = DateTime.UtcNow };
        s.Db.Workers.Add(worker);
        await s.Db.SaveChangesAsync();
        return worker;
    }

    private static async Task AddLog(TestServices s, Field field, Worker worker, DateTime day, double hours, int minute = 0, string? note = null)
    {
        s.Db.FieldWorkLogs.Add(new FieldWorkLog
        {
            FieldId = field.Id, WorkerId = worker.Id, WorkDate = day, HoursWorked = hours,
            HourlyRateAtEntry = worker.HourlyRate, Note = note, CreatedAt = new DateTime(2026, 6, 1).AddMinutes(minute),
        });
        await s.Db.SaveChangesAsync();
    }

    [Theory]
    [InlineData("growing", "2026-06-13", "harvest-overdue")]
    [InlineData("planning", "2026-06-13", "harvest-overdue")]
    [InlineData("growing", "2026-06-14", "harvest-soon")]
    [InlineData("growing", "2026-06-28", "harvest-soon")]
    [InlineData("growing", "2026-06-29", "")]
    [InlineData("harvested", "2026-06-01", "")]
    public void Harvest_codes_follow_the_date(string status, string harvest, string expected)
    {
        var codes = FieldBoardService.AttentionCodes(status, Today.AddDays(-30), DateTime.Parse(harvest), "Roma", Today);

        Assert.Equal(expected, string.Join(",", codes));
    }

    [Fact]
    public void Sown_or_growing_without_a_sowing_date_or_variety_needs_a_look_and_planning_does_not()
    {
        Assert.Equal(new[] { "no-sowing-date", "no-variety" }, FieldBoardService.AttentionCodes("sown", null, null, " ", Today));
        Assert.Equal(new[] { "no-variety" }, FieldBoardService.AttentionCodes("growing", Today, null, null, Today));
        Assert.Empty(FieldBoardService.AttentionCodes("planning", null, null, null, Today));
        Assert.Empty(FieldBoardService.AttentionCodes(null, null, null, null, Today));
        Assert.Empty(FieldBoardService.AttentionCodes("harvested", null, Today.AddDays(-5), null, Today));
    }

    [Fact]
    public async Task The_board_lists_top_level_fields_across_projects_with_their_sub_fields()
    {
        var s = TestServices.Create();
        await s.Projects.CreateProjectAsync("u1", new CreateProjectRequest { ProjectId = "p1", ProjectName = "Tomato", PlantType = "Vegetable" });
        await s.Projects.CreateProjectAsync("u1", new CreateProjectRequest { ProjectId = "p2", ProjectName = "Basil", PlantType = "Herb" });
        await s.Projects.CreateProjectAsync("u1", new CreateProjectRequest { ProjectId = "p3", ProjectName = "Empty", PlantType = "Herb" });
        var north = await AddField(s, "p1", "North", planted: false, createdAt: new DateTime(2026, 1, 1));
        var a = await AddField(s, "p1", "A", north, "growing", Today.AddDays(-20), Today.AddDays(40), "Roma", createdAt: new DateTime(2026, 2, 1));
        var b = await AddField(s, "p1", "B", north, createdAt: new DateTime(2026, 1, 15));
        await AddField(s, "p1", "Glasshouse", createdAt: new DateTime(2026, 3, 1));
        await AddField(s, "p2", "Bench", createdAt: new DateTime(2026, 3, 1));

        var board = await s.Board.GetBoardAsync("u1", null, 1, 20, Today);

        Assert.Equal(3, board.TotalCount);
        Assert.Equal(2, board.ProjectCount);
        // Projects by name, then the newest field first.
        Assert.Equal(new[] { "Bench", "Glasshouse", "North" }, board.Items.Select(f => f.Name));
        var row = board.Items.Single(f => f.Name == "North");
        Assert.True(row.IsContainer);
        Assert.Equal("Tomato", row.ProjectName);
        Assert.Equal(new[] { b.Id, a.Id }, row.SubFields.Select(f => f.Id));
        Assert.Equal("planning", row.SubFields[0].Status);
        Assert.Equal(100, row.SubFields[1].Area, 3);
        Assert.Empty(row.Attention);
        Assert.False(board.Items.Single(f => f.Name == "Bench").IsContainer);
    }

    [Fact]
    public async Task A_project_id_narrows_the_board_and_the_feed_to_that_project()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        await s.ProjectAsync("u1", "p2");
        var f1 = await AddField(s, "p1", "One");
        var f2 = await AddField(s, "p2", "Two");
        var w = await AddWorker(s);
        await AddLog(s, f1, w, Today, 1);
        await AddLog(s, f2, w, Today, 2);

        var board = await s.Board.GetBoardAsync("u1", "p2", 1, 20, Today);
        var logs = await s.Board.GetRecentWorkLogsAsync("u1", "p2", 10);

        Assert.Equal(new[] { "Two" }, board.Items.Select(f => f.Name));
        Assert.Equal(1, board.ProjectCount);
        Assert.Equal(new[] { "Two" }, logs.Select(l => l.FieldName));
    }

    [Fact]
    public async Task Paging_is_on_top_level_fields_and_the_page_size_is_capped_at_50()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        for (var i = 0; i < 55; i++) await AddField(s, "p1", $"F{i:00}", createdAt: new DateTime(2026, 1, 1).AddDays(i));

        var capped = await s.Board.GetBoardAsync("u1", null, 1, 500, Today);
        var second = await s.Board.GetBoardAsync("u1", null, 2, 50, Today);
        var clamped = await s.Board.GetBoardAsync("u1", null, -3, 0, Today);

        Assert.Equal(50, capped.PageSize);
        Assert.Equal(50, capped.Items.Count);
        Assert.Equal(2, capped.TotalPages);
        Assert.Equal(new[] { "F04", "F03", "F02", "F01", "F00" }, second.Items.Select(f => f.Name));
        Assert.Equal((1, 1), (clamped.Page, clamped.PageSize));
        Assert.Equal("F54", clamped.Items.Single().Name);
    }

    [Fact]
    public async Task Attention_counts_every_page_lists_ten_most_urgent_first_and_links_to_the_top_field()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        var north = await AddField(s, "p1", "North", planted: false);
        var overdue = await AddField(s, "p1", "Late", north, "growing", Today.AddDays(-60), Today.AddDays(-2), "Roma");
        var soon = await AddField(s, "p1", "Soon", north, "growing", Today.AddDays(-60), Today.AddDays(3), "Roma");
        await AddField(s, "p1", "Fine", north, "growing", Today.AddDays(-10), Today.AddDays(60), "Roma");
        await AddField(s, "p1", "Done", north, "harvested", Today.AddDays(-90), Today.AddDays(-30), null);
        for (var i = 0; i < 10; i++) await AddField(s, "p1", $"NoVariety{i}", status: "sown", sowing: Today);

        var board = await s.Board.GetBoardAsync("u1", null, 1, 1, Today);

        Assert.Equal(12, board.AttentionCount);
        Assert.Equal(FieldBoardService.MaxAttention, board.Attention.Count);
        Assert.Equal(overdue.Id, board.Attention[0].FieldId);
        Assert.Equal(new[] { "harvest-overdue" }, board.Attention[0].Codes);
        Assert.Equal((north.Id, "North", "Tomatoes"), (board.Attention[0].TopFieldId, board.Attention[0].TopFieldName, board.Attention[0].ProjectName));
        Assert.Equal(soon.Id, board.Attention[1].FieldId);
        Assert.Equal(new[] { "no-variety" }, board.Attention[2].Codes);
        Assert.Equal(board.Attention[2].FieldId, board.Attention[2].TopFieldId);
    }

    [Fact]
    public async Task The_database_filter_flags_exactly_the_fields_the_rules_give_codes_to()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        var statuses = new string?[] { null, "planning", "sown", "growing", "harvested" };
        var harvests = new DateTime?[] { null, Today.AddDays(-1), Today, Today.AddDays(14), Today.AddDays(15) };
        var sowings = new DateTime?[] { null, Today.AddDays(-30) };
        var varieties = new string?[] { null, "", "Roma" };
        var expected = new HashSet<int>();
        foreach (var st in statuses)
        foreach (var h in harvests)
        foreach (var so in sowings)
        foreach (var v in varieties)
        {
            var f = await AddField(s, "p1", "F", status: st, sowing: so, harvest: h, variety: v);
            if (FieldBoardService.AttentionCodes(st, so, h, v, Today).Count > 0) expected.Add(f.Id);
        }

        var board = await s.Board.GetBoardAsync("u1", null, 1, 50, Today);

        Assert.Equal(expected.Count, board.AttentionCount);
        Assert.All(board.Attention, a => Assert.Contains(a.FieldId, expected));
        Assert.All(board.Attention, a => Assert.NotEmpty(a.Codes));
    }

    [Fact]
    public async Task A_sub_field_whose_parent_is_in_another_project_is_left_out()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        await s.ProjectAsync("u2", "p2");
        var foreignParent = await AddField(s, "p2", "Theirs", planted: false);
        var mine = await AddField(s, "p1", "Mine", planted: false);
        var stray = await AddField(s, "p1", "Stray", foreignParent, "growing", null, Today.AddDays(-1), null);
        var w = await AddWorker(s);
        await AddLog(s, stray, w, Today, 1);

        var board = await s.Board.GetBoardAsync("u1", null, 1, 20, Today);
        var logs = await s.Board.GetRecentWorkLogsAsync("u1", null, 10);

        Assert.Equal(new[] { mine.Id }, board.Items.Select(f => f.Id));
        Assert.Equal(0, board.AttentionCount);
        Assert.Empty(logs);
    }

    [Fact]
    public async Task Recent_work_is_newest_first_capped_at_ten_and_names_the_top_field()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        var north = await AddField(s, "p1", "North", planted: false);
        var sub = await AddField(s, "p1", "A", north);
        var w = await AddWorker(s, "Omar");
        for (var i = 0; i < 12; i++) await AddLog(s, i % 2 == 0 ? sub : north, w, Today.AddDays(-i), 1 + i, note: $"n{i}");
        await AddLog(s, sub, w, Today, 0.5, minute: 5, note: "later same day");

        var top = await s.Board.GetRecentWorkLogsAsync("u1", null, 99);
        var one = await s.Board.GetRecentWorkLogsAsync("u1", null, 0);

        Assert.Equal(FieldBoardService.MaxRecentLogs, top.Count);
        Assert.Equal("later same day", top[0].Note);
        Assert.Equal("n0", top[1].Note);
        Assert.Equal((sub.Id, "A", north.Id, "North"), (top[0].FieldId, top[0].FieldName, top[0].TopFieldId, top[0].TopFieldName));
        Assert.Equal((north.Id, north.Id), (top[2].FieldId, top[2].TopFieldId));
        Assert.Equal(("Omar", "Tomatoes", "p1"), (top[0].WorkerName, top[0].ProjectName, top[0].ProjectId));
        Assert.Single(one);
    }

    [Fact]
    public void Recent_work_carries_no_rate_or_cost()
    {
        var names = typeof(RecentWorkLogDto).GetProperties().Select(p => p.Name).ToList();

        Assert.DoesNotContain(names, n => n.Contains("Rate") || n.Contains("Cost") || n == "WorkerId");
    }

    [Fact]
    public async Task A_user_with_no_fields_gets_an_empty_board()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");

        var board = await s.Board.GetBoardAsync("u1", null, 1, 20, Today);

        Assert.Empty(board.Items);
        Assert.Equal((0, 0, 0), (board.TotalCount, board.ProjectCount, board.AttentionCount));
    }

    [Fact]
    public async Task An_unreadable_outline_shows_area_zero_instead_of_failing_the_board()
    {
        var s = TestServices.Create();
        await s.ProjectAsync("u1", "p1");
        var broken = await AddField(s, "p1", "Broken");
        broken.VerticesJson = "not json";
        await s.Db.SaveChangesAsync();
        await AddField(s, "p1", "Fine");

        var board = await s.Board.GetBoardAsync("u1", null, 1, 20, Today);

        Assert.Equal(0, board.Items.Single(f => f.Name == "Broken").Area);
        Assert.Equal(100, board.Items.Single(f => f.Name == "Fine").Area, 3);
    }
}
