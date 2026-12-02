using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using System.Data.Common;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Selection;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// The ranking read and the bulk write against a real Postgres: the SQL of the
// "latest confirmed" query, how many queries a ranking needs, the all-or-nothing
// bulk, and the time of a population of 500.
public class SelectionRankingPostgresTests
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

    private static readonly RankingQuery Q = new(1, 500, null, null, null);

    private sealed record Fixture(TestServices S, string P, int Pop, List<PlantDto> Plants, TraitDefinition Weight, TraitDefinition Flavour, TraitDefinition Flag);

    private static async Task<Fixture> NewAsync(PostgresTestDb pg, int plants)
    {
        var s = new TestServices(pg.NewContext());
        var p = await s.ProjectAsync("u1", "p1");
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.CrossAsync(p, a, b, "Roma", count: plants);
        var weight = await s.AddTraitAsync(p, "Weight", TraitTypes.Number);
        var flavour = await s.AddTraitAsync(p, "Flavour", TraitTypes.Scale, "1", "2", "3", "4", "5");
        var flag = await s.AddTraitAsync(p, "Resistant", TraitTypes.Boolean);
        foreach (var t in new[] { weight, flavour, flag })
        {
            t.Direction = TraitDirections.Higher;
        }
        await s.Db.SaveChangesAsync();
        await s.Traits.SetTargetAsync(p, weight.Id, new TraitTargetRequest { Weight = 3, CutMax = 90 });
        await s.Traits.SetTargetAsync(p, flavour.Id, new TraitTargetRequest { Weight = 2 });
        await s.Traits.SetTargetAsync(p, flag.Id, new TraitTargetRequest { Weight = 1 });
        return new Fixture(s, p, f1.Plants[0].PopulationId, f1.Plants, weight, flavour, flag);
    }

    private static async Task AddObservationsAsync(Fixture f, int seed)
    {
        var rnd = new Random(seed);
        var levels = f.Flavour.Options.OrderBy(o => o.Position).ToList();
        foreach (var plant in f.Plants)
        {
            f.S.Db.PlantObservations.Add(Row(f, plant, f.Weight, o => o.NumericValue = rnd.Next(1, 100)));
            f.S.Db.PlantObservations.Add(Row(f, plant, f.Flavour, o => o.OptionId = levels[rnd.Next(levels.Count)].Id));
            f.S.Db.PlantObservations.Add(Row(f, plant, f.Flag, o => o.BoolValue = rnd.Next(2) == 0));
        }
        await f.S.Db.SaveChangesAsync();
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

    private static async Task<int> QueriesFor(PostgresTestDb pg, string project, int population)
    {
        var counter = new CommandCounter();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
        await new SelectionService(db).GetRankingAsync(project, population, Q);
        return counter.Count;
    }

    [PostgresFact]
    public async Task Latest_confirmed_wins_on_postgres_and_an_unconfirmed_newer_row_is_ignored()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 3);
        var (a, b, c) = (f.Plants[0], f.Plants[1], f.Plants[2]);
        f.S.Db.PlantObservations.AddRange(
            Row(f, a, f.Weight, o => { o.NumericValue = 99; o.ObservedOn = new DateOnly(2026, 5, 1); }),
            Row(f, a, f.Weight, o => o.NumericValue = 10),
            Row(f, a, f.Weight, o => { o.NumericValue = 80; o.ObservedOn = new DateOnly(2026, 7, 1); o.Confirmed = false; }),
            Row(f, b, f.Weight, o => o.NumericValue = 50),
            Row(f, c, f.Weight, o => o.NumericValue = 30),
            Row(f, c, f.Weight, o => o.NumericValue = 70));   // same day, created later: wins
        await f.S.Db.SaveChangesAsync();

        await using var db = pg.NewContext();
        var r = (await new SelectionService(db).GetRankingAsync(f.P, f.Pop, Q))!;

        Assert.Equal(new[] { c.PlantId, b.PlantId, a.PlantId }, r.Items.Items.Select(i => i.PlantId));
        Assert.Equal(100m, r.Items.Items[0].Score);
        Assert.Equal(0m, r.Items.Items[2].Score);
    }

    [PostgresFact]
    public async Task The_number_of_queries_does_not_grow_with_the_number_of_plants()
    {
        using var pg10 = TestDbContextFactory.CreatePostgres();
        using var pg500 = TestDbContextFactory.CreatePostgres();
        var small = await NewAsync(pg10, 10);
        var big = await NewAsync(pg500, 500);
        await AddObservationsAsync(small, 1);
        await AddObservationsAsync(big, 2);

        var queriesSmall = await QueriesFor(pg10, small.P, small.Pop);
        var queriesBig = await QueriesFor(pg500, big.P, big.Pop);

        Assert.Equal(queriesSmall, queriesBig);
        Assert.InRange(queriesBig, 1, 12);
    }

    [PostgresFact]
    public async Task A_population_of_500_with_three_traits_ranks_in_under_five_seconds()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 500);
        await AddObservationsAsync(f, 3);

        await using var db = pg.NewContext();
        var service = new SelectionService(db);
        await service.GetRankingAsync(f.P, f.Pop, Q);   // warm up the model and connection
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var r = (await service.GetRankingAsync(f.P, f.Pop, Q))!;
        sw.Stop();

        Assert.True(sw.ElapsedMilliseconds < 5000, $"took {sw.ElapsedMilliseconds} ms");
        Assert.Equal(500, r.RankedCount + r.CutCount);
        Assert.True(r.CutCount > 0);
        Assert.Equal(Enumerable.Range(1, r.RankedCount), r.Items.Items.Select(i => i.Rank!.Value));
    }

    [PostgresFact]
    public async Task A_bulk_write_that_fails_midway_persists_nothing()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 5);
        await f.S.Selection.SetDecisionAsync(f.P, f.Pop, f.Plants[0].PlantId, new SetDecisionRequest { Decision = "keep", Note = "stay" });
        var poisoned = f.Plants[4].PlantId;
        await f.S.Db.Database.ExecuteSqlRawAsync(@"
            CREATE FUNCTION fail_on_poison() RETURNS trigger AS $$
            BEGIN IF NEW.plant_id = '" + poisoned + @"' THEN RAISE EXCEPTION 'forced failure'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql;
            CREATE TRIGGER poison BEFORE INSERT ON selection_decisions FOR EACH ROW EXECUTE FUNCTION fail_on_poison();");

        await using var db = pg.NewContext();
        var items = f.Plants.Select((p, i) => new BulkDecisionItem { PlantId = p.PlantId, Decision = i == 0 ? null : "discard" }).ToList();
        await Assert.ThrowsAnyAsync<Exception>(() => new SelectionService(db).BulkAsync(f.P, f.Pop, new BulkDecisionsRequest { Items = items }));

        await using var check = pg.NewContext();
        var row = await check.SelectionDecisions.AsNoTracking().SingleAsync();   // still only the original, not cleared
        Assert.Equal(f.Plants[0].PlantId, row.PlantId);
        Assert.Equal("keep", row.Decision);
        Assert.Equal("stay", row.Note);
    }

    [PostgresFact]
    public async Task Bulk_with_a_plant_of_another_population_is_409_and_a_foreign_one_404_with_zero_rows_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 3);
        var founder = await f.S.Db.ProjectItems.AsNoTracking().FirstAsync(i => i.PopulationId != f.Pop);
        await f.S.ProjectAsync("u2", "p2");
        var foreign = await f.S.FounderAsync("p2");

        await using var db = pg.NewContext();
        var service = new SelectionService(db);
        await TestServices.Rejects(() => service.BulkAsync(f.P, f.Pop, new BulkDecisionsRequest
        {
            Items = new() { new BulkDecisionItem { PlantId = f.Plants[0].PlantId, Decision = "keep" }, new BulkDecisionItem { PlantId = founder.PlantId, Decision = "keep" } },
        }), "plant_not_in_population", 409);
        Assert.Null(await service.BulkAsync(f.P, f.Pop, new BulkDecisionsRequest
        {
            Items = new() { new BulkDecisionItem { PlantId = f.Plants[0].PlantId, Decision = "keep" }, new BulkDecisionItem { PlantId = foreign.PlantId, Decision = "keep" } },
        }));

        await using var check = pg.NewContext();
        Assert.Equal(0, await check.SelectionDecisions.CountAsync());
    }

    [PostgresFact]
    public async Task Decisions_upsert_to_one_row_and_the_kept_read_follows_the_plants_population_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, 3);
        var id = f.Plants[0].PlantId;

        await using var db = pg.NewContext();
        var service = new SelectionService(db);
        await service.SetDecisionAsync(f.P, f.Pop, id, new SetDecisionRequest { Decision = "keep", Note = "x" });
        await service.SetDecisionAsync(f.P, f.Pop, id, new SetDecisionRequest { Decision = "keep", Note = "y" });
        await service.BulkAsync(f.P, f.Pop, new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = f.Plants[1].PlantId, Decision = "keep" } } });

        await using var check = pg.NewContext();
        Assert.Equal(2, await check.SelectionDecisions.CountAsync());
        var kept = await new SelectionService(check).GetKeptPlantsAsync(f.P, f.Pop);
        Assert.Equal(2, kept.Count);
        Assert.Equal("y", kept.Single(k => k.PlantId == id).Note);
        Assert.Empty(await new SelectionService(check).GetKeptPlantsAsync(f.P, f.Pop + 999));
    }
}
