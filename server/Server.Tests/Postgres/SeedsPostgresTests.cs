using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Pollinations and seed lots against a real Postgres: the CHECKs and composite
// keys (raw SQL plays a buggy or hostile writer that skips the services), the
// plant-delete ordering, the project cascade, concurrent writers and the
// number of commands at scale.
public class SeedsPostgresTests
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

        public override InterceptionResult<int> NonQueryExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<int> result)
        {
            Interlocked.Increment(ref Count);
            return result;
        }

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref Count);
            return ValueTask.FromResult(result);
        }
    }

    private sealed record Fixture(PostgresTestDb Pg, TestServices S, int Pop, List<PlantDto> Plants);

    private static async Task<Fixture> NewAsync(PostgresTestDb pg, int count = 3, PedigreeOptions? options = null)
    {
        var s = new TestServices(pg.NewContext(), options);
        await s.ProjectAsync("u1", "p1");
        var a = await s.FounderAsync("p1");
        var b = await s.FounderAsync("p1");
        var f1 = await s.CrossAsync("p1", a, b, "Roma", count: count);
        var pop = f1.Plants[0].PopulationId;
        await s.KeepAsync("p1", pop, f1.Plants.ToArray());
        return new Fixture(pg, s, pop, f1.Plants);
    }

    // A second context (a second request) on the same database and options.
    private static TestServices Another(Fixture f) => new(f.Pg.NewContext(), f.S.Options);

    private static async Task<string?> SqlStateAsync(Func<Task> action)
    {
        try
        {
            await action();
            return null;
        }
        catch (PostgresException ex)
        {
            return ex.SqlState;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg)
        {
            return pg.SqlState;
        }
    }

    private const string ForeignKey = "23503";
    private const string Check = "23514";

    private static Task<int> InsertPollination(AppDbContext db, string project, string? mother, string? father, bool self = true, string? motherTag = null, string? fatherTag = null) =>
        db.Database.ExecuteSqlAsync($@"INSERT INTO pollinations (project_id, mother_plant_id, father_plant_id, mother_removed_tag, father_removed_tag, is_self, pollinated_on)
            VALUES ({project}, {mother}, {father}, {motherTag}, {fatherTag}, {self}, {new DateOnly(2026, 5, 1)})");

    private static Task<int> InsertLot(AppDbContext db, string project, long pollination, int? count, int sown = 0, string? storage = null) =>
        db.Database.ExecuteSqlAsync($@"INSERT INTO seed_lots (project_id, pollination_id, seed_count, sown_count, storage_location)
            VALUES ({project}, {pollination}, {count}, {sown}, {storage})");

    private static Task<long> Count(AppDbContext db, string table) =>
        db.Database.SqlQueryRaw<long>($"SELECT count(*) AS \"Value\" FROM {table}").SingleAsync();

    // ---- hostile raw SQL ----

    [PostgresFact]
    public async Task Pollinations_refuse_cross_project_parents_bad_self_rows_and_bad_parent_columns()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.ProjectAsync("u2", "p2");
        var other = await f.S.FounderAsync("p2");
        await using var db = pg.NewContext();
        var a = f.Plants[0].PlantId;
        var b = f.Plants[1].PlantId;

        Assert.Null(await SqlStateAsync(() => InsertPollination(db, "p1", a, a)));
        // A plant of project p2 as a parent of a p1 row, and a p1 plant in a p2 row.
        Assert.Equal(ForeignKey, await SqlStateAsync(() => InsertPollination(db, "p1", other.PlantId, other.PlantId)));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => InsertPollination(db, "p2", a, a)));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => InsertPollination(db, "p1", a, other.PlantId, self: false)));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => InsertPollination(db, "no-such-project", a, a)));
        // is_self with different parents.
        Assert.Equal(Check, await SqlStateAsync(() => InsertPollination(db, "p1", a, b, self: true)));
        // A parent with no id and no removed tag, and with both.
        Assert.Equal(Check, await SqlStateAsync(() => InsertPollination(db, "p1", null, a, self: false)));
        Assert.Equal(Check, await SqlStateAsync(() => InsertPollination(db, "p1", a, a, self: true, motherTag: "X-1")));
        // A removed parent, as the delete writes it.
        Assert.Null(await SqlStateAsync(() => InsertPollination(db, "p1", null, null, self: true, motherTag: "X-1", fatherTag: "X-1")));
        Assert.Equal(2L, await Count(db, "pollinations"));
    }

    [PostgresFact]
    public async Task Lots_refuse_cross_project_pollinations_and_numbers_the_services_would_refuse()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.ProjectAsync("u2", "p2");
        await using var db = pg.NewContext();
        var a = f.Plants[0].PlantId;
        Assert.Null(await SqlStateAsync(() => InsertPollination(db, "p1", a, a)));
        var poll = await db.Database.SqlQueryRaw<long>("SELECT id AS \"Value\" FROM pollinations").SingleAsync();

        Assert.Null(await SqlStateAsync(() => InsertLot(db, "p1", poll, 10, 4)));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => InsertLot(db, "p2", poll, 10)));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => InsertLot(db, "p1", poll + 1000, 10)));
        Assert.Equal(Check, await SqlStateAsync(() => InsertLot(db, "p1", poll, 10, 11)));      // sown > count
        Assert.Equal(Check, await SqlStateAsync(() => InsertLot(db, "p1", poll, null, 1)));     // sown with no count
        Assert.Equal(Check, await SqlStateAsync(() => InsertLot(db, "p1", poll, 10, -1)));
        Assert.Equal(Check, await SqlStateAsync(() => InsertLot(db, "p1", poll, 100001)));
        Assert.Equal(Check, await SqlStateAsync(() => InsertLot(db, "p1", poll, -1)));
        Assert.Equal(Check, await SqlStateAsync(() => InsertLot(db, "p1", poll, 1, 0, new string('x', 101))));
        Assert.Null(await SqlStateAsync(() => InsertLot(db, "p1", poll, 100000, 100000, new string('x', 100))));

        // The conditional update the service uses cannot push sown above the count either.
        Assert.Equal(Check, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"UPDATE seed_lots SET seed_count = 2 WHERE sown_count = 4")));
        Assert.Equal(Check, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"UPDATE seed_lots SET sown_count = sown_count + 1000000 WHERE sown_count = 4")));
    }

    [PostgresFact]
    public async Task A_referenced_plant_or_a_pollination_with_lots_cannot_be_deleted_by_raw_sql_and_the_project_cascade_still_works()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();
        var a = f.Plants[0].PlantId;
        await InsertPollination(db, "p1", a, a);
        var poll = await db.Database.SqlQueryRaw<long>("SELECT id AS \"Value\" FROM pollinations").SingleAsync();
        await InsertLot(db, "p1", poll, 10);

        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM project_items WHERE plant_id = {a}")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM pollinations WHERE id = {poll}")));
        Assert.Equal(1L, await Count(db, "seed_lots"));

        // Deleting the whole project takes plants, pollinations and lots in one statement.
        Assert.Null(await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM projects WHERE project_id = 'p1'")));
        Assert.Equal((0L, 0L, 0L), (await Count(db, "pollinations"), await Count(db, "seed_lots"), await Count(db, "project_items")));
    }

    [PostgresFact]
    public async Task Deleting_a_plant_through_the_service_keeps_its_pollination_with_the_tag_and_survives_a_cross()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var pols = (await f.S.SelfAsync("p1", f.Pop, f.Plants)).Pollinations;
        await f.S.Pollinations.AddLotAsync("p1", pols[0].Id, new SeedLotRequest { SeedCount = 7 });
        var plant = f.Plants[0];

        var result = await f.S.Plants.DeleteAsync("p1", plant.PlantId, confirm: true);

        Assert.Equal(DeletePlantStatus.Deleted, result.Status);
        await using var db = pg.NewContext();
        var row = await db.Pollinations.AsNoTracking().SingleAsync(p => p.Id == pols[0].Id);
        Assert.Null(row.MotherPlantId);
        Assert.Null(row.FatherPlantId);
        Assert.Equal(plant.Tag, row.MotherRemovedTag);
        Assert.Equal(plant.Tag, row.FatherRemovedTag);
        Assert.Equal(2, row.RowVersion);
        Assert.Equal(1L, await Count(db, "seed_lots"));
        Assert.Equal(3L, await Count(db, "pollinations"));
    }

    // ---- concurrency ----

    [PostgresFact]
    public async Task Mark_selfed_twice_at_once_records_each_plant_once()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, count: 5);

        var runs = Enumerable.Range(0, 4).Select(_ => Task.Run(async () =>
        {
            try
            {
                await Another(f).SelfAsync("p1", f.Pop, f.Plants);
                return "ok";
            }
            catch (PedigreeException ex)
            {
                return ex.Code;
            }
        })).ToList();
        var outcomes = await Task.WhenAll(runs);

        Assert.Equal(1, outcomes.Count(o => o == "ok"));
        Assert.All(outcomes.Where(o => o != "ok"), o => Assert.Contains(o, new[] { PedigreeCodes.AlreadySelfed, PedigreeCodes.WriteConflict }));
        await using var db = pg.NewContext();
        Assert.Equal(5L, await Count(db, "pollinations"));
    }

    [PostgresFact]
    public async Task The_same_client_batch_id_in_parallel_creates_one_batch_and_replays_the_rest()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, count: 4);
        var id = Guid.NewGuid();

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(() => Another(f).SelfAsync("p1", f.Pop, f.Plants, id))));

        Assert.Equal(1, results.Count(r => !r.Replayed));
        Assert.Equal(3, results.Count(r => r.Replayed));
        Assert.All(results, r => Assert.Equal(4, r.Pollinations.Count));
        await using var db = pg.NewContext();
        Assert.Equal(4L, await Count(db, "pollinations"));
    }

    [PostgresFact]
    public async Task The_lot_cap_holds_under_parallel_adds()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, options: new PedigreeOptions { MaxLotsPerPollination = 2 });
        var po = (await f.S.SelfAsync("p1", f.Pop, f.Plants.Take(1))).Pollinations[0];

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(async () =>
        {
            try
            {
                await Another(f).Pollinations.AddLotAsync("p1", po.Id, new SeedLotRequest { SeedCount = 1 });
                return "ok";
            }
            catch (PedigreeException ex)
            {
                return ex.Code;
            }
        })));

        Assert.Equal(2, outcomes.Count(o => o == "ok"));
        Assert.All(outcomes.Where(o => o != "ok"), o => Assert.Equal(PedigreeCodes.QuotaExceeded, o));
        await using var db = pg.NewContext();
        Assert.Equal(2L, await Count(db, "seed_lots"));
    }

    [PostgresFact]
    public async Task Deleting_a_pollination_against_adding_a_lot_never_loses_a_lot_silently()
    {
        for (var round = 0; round < 5; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var f = await NewAsync(pg);
            var po = (await f.S.SelfAsync("p1", f.Pop, f.Plants.Take(1))).Pollinations[0];

            var add = Task.Run(async () =>
            {
                try { return await Another(f).Pollinations.AddLotAsync("p1", po.Id, new SeedLotRequest { SeedCount = 3 }) is not null ? "added" : "gone"; }
                catch (PedigreeException ex) { return ex.Code; }
            });
            var delete = Task.Run(async () =>
            {
                try { return (await Another(f).Pollinations.DeleteAsync("p1", po.Id, false, null)).ToString(); }
                catch (PedigreeException ex) { return ex.Code; }
            });
            var outcomes = new[] { await add, await delete };

            await using var db = pg.NewContext();
            var polls = await Count(db, "pollinations");
            var lots = await Count(db, "seed_lots");
            if (outcomes[0] == "added")
            {
                // Either the lot was added first (the delete then refused it), or the delete lost.
                Assert.Equal(1L, polls);
                Assert.Equal(1L, lots);
                Assert.Equal(PedigreeCodes.HasLots, outcomes[1]);
            }
            else
            {
                Assert.Equal("gone", outcomes[0]);
                Assert.Equal(0L, polls);
                Assert.Equal(0L, lots);
            }
        }
    }

    [PostgresFact]
    public async Task Deleting_a_plant_while_it_is_being_marked_selfed_retries_and_never_leaves_a_dangling_parent()
    {
        for (var round = 0; round < 8; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var f = await NewAsync(pg, count: 2);
            var plant = f.Plants[0];

            var mark = Task.Run(async () =>
            {
                try { await Another(f).SelfAsync("p1", f.Pop, new[] { plant }); return "ok"; }
                catch (PedigreeException ex) { return ex.Code; }
            });
            var delete = Task.Run(async () =>
            {
                // The delete itself must never fail: it re-reads the plant's pollinations on every attempt.
                return (await Another(f).Plants.DeleteAsync("p1", plant.PlantId, confirm: true)).Status;
            });
            var marked = await mark;
            Assert.Equal(DeletePlantStatus.Deleted, await delete);

            Assert.Contains(marked, new[] { "ok", PedigreeCodes.ParentNotFound, PedigreeCodes.NotKept, PedigreeCodes.WriteConflict });
            await using var db = pg.NewContext();
            Assert.Equal(0L, await db.Database.SqlQueryRaw<long>($"SELECT count(*) AS \"Value\" FROM project_items WHERE plant_id = '{plant.PlantId}'").SingleAsync());
            // Whatever was recorded keeps the tag as text and points at nothing.
            var rows = await db.Pollinations.AsNoTracking().ToListAsync();
            Assert.Equal(marked == "ok" ? 1 : 0, rows.Count);
            Assert.All(rows, r =>
            {
                Assert.Null(r.MotherPlantId);
                Assert.Null(r.FatherPlantId);
                Assert.Equal(plant.Tag, r.MotherRemovedTag);
                Assert.Equal(plant.Tag, r.FatherRemovedTag);
            });
        }
    }

    [PostgresFact]
    public async Task Harvest_day_creating_the_first_lot_of_the_same_pollination_at_once_gives_exactly_one_lot()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var pols = (await f.S.SelfAsync("p1", f.Pop, f.Plants.Take(2))).Pollinations;

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 4).Select(i => Task.Run(async () =>
        {
            try
            {
                var items = new List<BulkCountItem> { new() { PollinationId = pols[0].Id, SeedCount = 5 + i }, new() { PollinationId = pols[1].Id, SeedCount = 1 } };
                if (i % 2 == 1) items.Reverse();
                await Another(f).SeedLots.SetCountsAsync("p1", new BulkCountsRequest { Items = items });
                return "ok";
            }
            catch (PedigreeException ex)
            {
                return ex.Code;
            }
        })));

        Assert.Equal(1, outcomes.Count(o => o == "ok"));
        Assert.All(outcomes.Where(o => o != "ok"), o => Assert.Equal(PedigreeCodes.AlreadyHarvested, o));
        Assert.Equal(2, await f.S.Db.SeedLots.CountAsync());
    }

    [PostgresFact]
    public async Task Counts_against_a_count_edit_of_the_same_lot_one_wins_and_the_other_is_told()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var po = (await f.S.SelfAsync("p1", f.Pop, f.Plants.Take(1))).Pollinations[0];
        var lot = (await f.S.Pollinations.AddLotAsync("p1", po.Id, new SeedLotRequest()))!;

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 4).Select(i => Task.Run(async () =>
        {
            try
            {
                var s = Another(f);
                if (i % 2 == 0)
                    await s.SeedLots.UpdateAsync("p1", lot.LotId!.Value, new SeedLotUpdateRequest { SeedCount = 10 + i, Version = lot.Version });
                else
                    await s.SeedLots.SetCountsAsync("p1", new BulkCountsRequest { Items = new() { new BulkCountItem { LotId = lot.LotId, SeedCount = 10 + i, Version = lot.Version } } });
                return "ok";
            }
            catch (PedigreeException ex)
            {
                return ex.Code;
            }
        })));

        Assert.Equal(1, outcomes.Count(o => o == "ok"));
        Assert.All(outcomes.Where(o => o != "ok"), o => Assert.Equal(PedigreeCodes.VersionConflict, o));
        Assert.Equal(lot.Version + 1, (await Another(f).SeedLots.GetAsync("p1", lot.LotId!.Value))!.Version);
    }

    // ---- scale ----

    private static AppDbContext Counted(PostgresTestDb pg, CommandCounter counter) =>
        new(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);

    private static async Task InsertPlantsAsync(AppDbContext db, int population, int count) =>
        await db.Database.ExecuteSqlAsync($@"INSERT INTO project_items (plant_id, project_id, tag, population_id)
            SELECT 'bp' || g, 'p1', 'BP-' || g, {population} FROM generate_series(1, {count}) g");

    [PostgresFact]
    public async Task Mark_selfed_for_1000_plants_uses_the_same_number_of_commands_as_for_10()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, count: 1);
        await using var setup = pg.NewContext();
        await InsertPlantsAsync(setup, f.Pop, 1000);
        await setup.Database.ExecuteSqlAsync($@"INSERT INTO selection_decisions (project_id, population_id, plant_id, decision)
            SELECT 'p1', {f.Pop}, plant_id, 'keep' FROM project_items WHERE plant_id LIKE 'bp%'");

        async Task<int> RunAsync(int n)
        {
            var counter = new CommandCounter();
            await using var db = Counted(pg, counter);
            var s = new TestServices(db);
            var plants = Enumerable.Range(1, n).Select(i => new PlantDto { PlantId = "bp" + i }).ToList();
            var result = await s.SelfAsync("p1", f.Pop, plants, repeat: true);
            Assert.Equal(n, result.Pollinations.Count);
            return counter.Count;
        }

        var small = await RunAsync(10);
        var big = await RunAsync(1000);
        Assert.Equal(small, big);
        Assert.InRange(big, 1, 14);
        Assert.Equal(1010L, await Count(setup, "pollinations"));
    }

    [PostgresFact]
    public async Task An_Inventory_page_of_10000_lots_takes_at_most_four_commands_and_a_kept_page_a_constant_extra_one()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, count: 1);
        await using var setup = pg.NewContext();
        await InsertPlantsAsync(setup, f.Pop, 500);
        await setup.Database.ExecuteSqlAsync($@"INSERT INTO selection_decisions (project_id, population_id, plant_id, decision)
            SELECT 'p1', {f.Pop}, plant_id, 'keep' FROM project_items WHERE plant_id LIKE 'bp%'");

        async Task<int> KeptCommandsAsync()
        {
            var counter = new CommandCounter();
            await using var db = Counted(pg, counter);
            var page = await new SelectionService(db).GetKeptPageAsync("p1", f.Pop, 1, 500);
            Assert.Equal(501, page!.TotalCount);
            return counter.Count;
        }
        var keptBefore = await KeptCommandsAsync();

        // 20,000 pollinations over the 500 plants, half of them with one lot.
        await setup.Database.ExecuteSqlAsync($@"INSERT INTO pollinations (project_id, mother_plant_id, father_plant_id, is_self, pollinated_on)
            SELECT 'p1', 'bp' || (1 + g % 500), 'bp' || (1 + g % 500), true, current_date FROM generate_series(1, 20000) g");
        await setup.Database.ExecuteSqlAsync($@"INSERT INTO seed_lots (project_id, pollination_id, harvested_on, seed_count, storage_location)
            SELECT project_id, id, current_date - (id % 300)::int, (id % 50), 'Box ' || (id % 7) FROM pollinations WHERE id % 2 = 0");
        Assert.Equal(10000L, await Count(setup, "seed_lots"));

        // The seed totals are one grouped query whatever the number of pollinations.
        Assert.Equal(keptBefore, await KeptCommandsAsync());

        foreach (var query in new[]
        {
            new SeedLotQuery(), new SeedLotQuery { Sort = "remaining", Page = 40 }, new SeedLotQuery { Sort = "parent", Page = 3 },
            new SeedLotQuery { Sort = "created" }, new SeedLotQuery { Status = "notHarvested", PageSize = 100 },
            new SeedLotQuery { Status = "hasSeed", Q = "box 3" }, new SeedLotQuery { Q = "BP-1" }, new SeedLotQuery { PlantId = "bp7" },
        })
        {
            var counter = new CommandCounter();
            await using var db = Counted(pg, counter);
            var page = await new SeedLotService(db, Microsoft.Extensions.Options.Options.Create(new SeedsBank.Server.Services.Pedigree.PedigreeOptions())).GetInventoryAsync("p1", query);
            Assert.InRange(page.Items.Count, 1, 100);
            Assert.True(counter.Count <= 4, $"{counter.Count} commands for {query.Sort}/{query.Status}/{query.Q}");
        }

        // Paging covers every row once, in a stable order.
        await using var db2 = pg.NewContext();
        var service = new SeedLotService(db2, Microsoft.Extensions.Options.Options.Create(new SeedsBank.Server.Services.Pedigree.PedigreeOptions()));
        var seen = new HashSet<(long, long?)>();
        for (var page = 1; page <= 3; page++)
        {
            var result = await service.GetInventoryAsync("p1", new SeedLotQuery { Page = page, PageSize = 100, Sort = "remaining" });
            foreach (var item in result.Items) Assert.True(seen.Add((item.PollinationId, item.LotId)));
        }
        Assert.Equal(300, seen.Count);
    }

    [PostgresFact]
    public async Task Cross_preview_and_cross_batch_use_the_same_number_of_commands_for_1_and_500_mothers()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg, count: 1);
        await using var setup = pg.NewContext();
        await InsertPlantsAsync(setup, f.Pop, 500);
        await setup.Database.ExecuteSqlAsync($@"INSERT INTO selection_decisions (project_id, population_id, plant_id, decision)
            SELECT 'p1', {f.Pop}, plant_id, 'keep' FROM project_items WHERE plant_id LIKE 'bp%'");
        // A founder as the father, so the sibling-line path is exercised too.
        var founder = await f.S.FounderAsync("p1");
        await f.S.KeepAsync("p1", founder.PopulationId, founder);

        async Task<(int Preview, int Batch)> RunAsync(int n)
        {
            var mothers = Enumerable.Range(1, n).Select(i => new PlantDto { PlantId = "bp" + i }).ToList();
            var previewCounter = new CommandCounter();
            await using (var db = Counted(pg, previewCounter))
            {
                var preview = await new TestServices(db).Pollinations.CrossPreviewAsync("p1", new CrossPreviewRequest
                    { FatherPlantId = founder.PlantId, MotherPlantIds = mothers.Select(m => m.PlantId).ToList(), AlsoReverse = true });
                Assert.Equal(n * 2, preview.Items.Count);
            }
            var batchCounter = new CommandCounter();
            await using (var db = Counted(pg, batchCounter))
            {
                var result = await new TestServices(db).CrossBatchAsync("p1", founder, mothers, f.Pop, reverse: true, repeat: true);
                Assert.Equal(n * 2, result.Pollinations.Count);
            }
            return (previewCounter.Count, batchCounter.Count);
        }

        var small = await RunAsync(1);
        var big = await RunAsync(500);
        Assert.Equal(small.Preview, big.Preview);
        Assert.InRange(big.Preview, 1, 12);
        Assert.Equal(small.Batch, big.Batch);
        Assert.InRange(big.Batch, 1, 16);
        Assert.Equal(1002L, await Count(setup, "pollinations"));
    }
}
