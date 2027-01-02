using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Selection;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Step 9, S5 on a real Postgres: the SQL of the "latest value" query (confirmed beats a newer suggestion, the newest
// suggestion otherwise), one command for the values whatever the number of plants, and a constant number of queries
// for a whole summary and for a member page.
public class GroupsPostgresTests
{
    private sealed class CommandCounter : DbCommandInterceptor
    {
        public int Count;

        public override InterceptionResult<DbDataReader> ReaderExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
        {
            Interlocked.Increment(ref Count);
            return result;
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Count);
            return ValueTask.FromResult(result);
        }
    }

    private sealed record Fixture(TestServices S, string P, int Pop, List<PlantDto> Plants, TraitDefinition Colour, TraitDefinition Ripe);

    private static async Task<Fixture> NewAsync(PostgresTestDb pg, int plants)
    {
        var s = new TestServices(pg.NewContext());
        var p = await s.ProjectAsync();
        var f1 = await s.CrossAsync(p, await s.FounderAsync(p), await s.FounderAsync(p), "Roma", count: plants);
        var colour = await s.AddTraitAsync(p, "Colour", TraitTypes.Category, "Red", "Yellow", "Green");
        var ripe = await s.AddTraitAsync(p, "Ripe", TraitTypes.Boolean);
        colour.AiSuggest = true;
        ripe.AiSuggest = true;
        await s.Db.SaveChangesAsync();
        return new Fixture(s, p, f1.Plants[0].PopulationId, f1.Plants, colour, ripe);
    }

    private static PlantObservation Row(Fixture f, PlantDto plant, TraitDefinition trait, Action<PlantObservation> set)
    {
        var o = new PlantObservation
        {
            ProjectId = f.P, PlantId = plant.PlantId, TraitId = trait.Id, ObservedOn = new DateOnly(2026, 6, 1),
            Source = ObservationSources.Typed, Confirmed = true, CreatedAt = DateTime.UtcNow,
        };
        set(o);
        return o;
    }

    private static void Ai(PlantObservation o)
    {
        o.Source = ObservationSources.AiSuggested;
        o.Confirmed = false;
        o.AiConfidence = "low";
        o.AiReason = "guess";
    }

    private static async Task SeedAsync(Fixture f, int seed)
    {
        var rnd = new Random(seed);
        foreach (var plant in f.Plants)
        {
            var confirmed = rnd.Next(2) == 0;
            f.S.Db.PlantObservations.Add(Row(f, plant, f.Colour, o =>
            {
                o.OptionId = f.Colour.Options[rnd.Next(3)].Id;
                if (!confirmed) Ai(o);
            }));
            if (rnd.Next(4) != 0) f.S.Db.PlantObservations.Add(Row(f, plant, f.Ripe, o => o.BoolValue = rnd.Next(2) == 0));
        }
        await f.S.Db.SaveChangesAsync();
    }

    [PostgresFact]
    public async Task Confirmed_beats_a_newer_suggestion_and_the_newest_suggestion_is_used_otherwise_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 4);
        var red = f.Colour.Options[0].Id;
        var yellow = f.Colour.Options[1].Id;
        var green = f.Colour.Options[2].Id;
        f.S.Db.PlantObservations.AddRange(
            Row(f, f.Plants[0], f.Colour, o => o.OptionId = red),
            Row(f, f.Plants[0], f.Colour, o => { o.OptionId = yellow; o.ObservedOn = new DateOnly(2026, 7, 1); Ai(o); }),   // newer, unconfirmed: loses
            Row(f, f.Plants[1], f.Colour, o => { o.OptionId = red; Ai(o); }),
            Row(f, f.Plants[1], f.Colour, o => { o.OptionId = green; o.ObservedOn = new DateOnly(2026, 7, 1); Ai(o); }),    // newest suggestion wins
            Row(f, f.Plants[2], f.Colour, o => o.OptionId = red),
            Row(f, f.Plants[2], f.Colour, o => { o.OptionId = green; o.CreatedAt = DateTime.UtcNow.AddMinutes(1); }),       // same day, created later
            Row(f, f.Plants[3], f.Colour, o => { o.OptionId = yellow; Ai(o); o.Confirmed = true; o.ConfirmedAt = DateTime.UtcNow; }));
        await f.S.Db.SaveChangesAsync();

        await using var db = pg.NewContext();
        var rows = (await GroupValues.LoadAsync(db, f.P, f.Pop, new[] { f.Colour.Id })).ToDictionary(r => r.PlantId);

        Assert.Equal(4, rows.Count);
        Assert.Equal((red, true), (rows[f.Plants[0].PlantId].OptionId, rows[f.Plants[0].PlantId].Confirmed));
        Assert.Equal((green, false), (rows[f.Plants[1].PlantId].OptionId, rows[f.Plants[1].PlantId].Confirmed));
        Assert.Equal((green, true), (rows[f.Plants[2].PlantId].OptionId, rows[f.Plants[2].PlantId].Confirmed));
        Assert.Equal((yellow, true), (rows[f.Plants[3].PlantId].OptionId, rows[f.Plants[3].PlantId].Confirmed));
    }

    [PostgresFact]
    public async Task The_values_are_one_query_whatever_the_number_of_plants()
    {
        using var pg10 = TestDbContextFactory.CreatePostgres();
        using var pg400 = TestDbContextFactory.CreatePostgres();
        var small = await NewAsync(pg10, 10);
        var big = await NewAsync(pg400, 400);
        await SeedAsync(small, 1);
        await SeedAsync(big, 2);

        foreach (var (pg, f) in new[] { (pg10, small), (pg400, big) })
        {
            var counter = new CommandCounter();
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);

            var rows = await GroupValues.LoadAsync(db, f.P, f.Pop, new[] { f.Colour.Id, f.Ripe.Id });

            Assert.Equal(1, counter.Count);
            Assert.True(rows.Count >= f.Plants.Count);
        }
    }

    [PostgresFact]
    public async Task A_summary_and_a_member_page_need_a_constant_number_of_queries()
    {
        using var pg10 = TestDbContextFactory.CreatePostgres();
        using var pg400 = TestDbContextFactory.CreatePostgres();
        var small = await NewAsync(pg10, 10);
        var big = await NewAsync(pg400, 400);
        await SeedAsync(small, 1);
        await SeedAsync(big, 2);

        async Task<(int Summary, int Members)> CountAsync(PostgresTestDb pg, Fixture f)
        {
            var counter = new CommandCounter();
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
            var service = new GroupService(db);
            var summary = (await service.GetGroupsAsync(f.P, f.Pop, null))!;
            var afterSummary = counter.Count;
            await service.GetGroupPlantsAsync(f.P, f.Pop, null, summary.Groups[0].Key, 1, 100);
            return (afterSummary, counter.Count - afterSummary);
        }

        var a = await CountAsync(pg10, small);
        var b = await CountAsync(pg400, big);

        Assert.Equal(a, b);
        Assert.InRange(b.Summary, 1, 10);
        Assert.InRange(b.Members, 1, 10);
    }

    [PostgresFact]
    public async Task A_population_of_400_groups_and_pages_on_postgres_with_the_same_numbers()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 400);
        await SeedAsync(f, 3);

        await using var db = pg.NewContext();
        var service = new GroupService(db);
        var summary = (await service.GetGroupsAsync(f.P, f.Pop, null))!;
        var inGroups = summary.Groups.Sum(g => g.PlantCount);
        Assert.Equal(400, inGroups + summary.Unsure.PlantCount);

        var all = new List<string>();
        var page = 1;
        PagedResultDto<GroupPlantDto> p;
        do
        {
            p = (await service.GetGroupPlantsAsync(f.P, f.Pop, null, summary.Groups[0].Key, page++, 7))!;
            all.AddRange(p.Items.Select(i => i.PlantId));
        } while (p.Items.Count > 0 && all.Count < p.TotalCount);

        Assert.Equal(summary.Groups[0].PlantCount, all.Count);
        Assert.Equal(all.Count, all.Distinct().Count());
    }
}
