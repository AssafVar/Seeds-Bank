using System.Data.Common;
using System.Text.Json;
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

// Sowing against a real Postgres: the constraints (raw SQL plays a buggy or
// hostile writer that skips the services), several devices sowing one lot,
// undo against the data that blocks it, lock order, and the cost at scale.
public class SowingsPostgresTests
{
    private const string ForeignKey = "23503";
    private const string Check = "23514";
    private const string Unique = "23505";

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

    // An F1 line "Roma" of kept plants, each selfed once, each with one counted lot.
    private sealed record World(PostgresTestDb Pg, TestServices S, int Pop, List<PlantDto> Plants, List<long> Lots);

    private static async Task<World> NewAsync(PostgresTestDb pg, int plants = 3, int seeds = 20, PedigreeOptions? options = null)
    {
        var s = new TestServices(pg.NewContext(), options);
        await s.ProjectAsync("u1", "p1");
        var a = await s.FounderAsync("p1");
        var b = await s.FounderAsync("p1");
        var f1 = await s.CrossAsync("p1", a, b, "Roma", count: plants);
        var pop = f1.Plants[0].PopulationId;
        await s.KeepAsync("p1", pop, f1.Plants.ToArray());
        var pols = (await s.SelfAsync("p1", pop, f1.Plants, on: new DateOnly(2026, 5, 1))).Pollinations;
        var lots = new List<long>();
        foreach (var plant in f1.Plants)
        {
            var pol = pols.Single(x => x.Mother!.PlantId == plant.PlantId);
            lots.Add((await s.Pollinations.AddLotAsync("p1", pol.Id, new SeedLotRequest { SeedCount = seeds }))!.LotId!.Value);
        }
        return new World(pg, s, pop, f1.Plants, lots);
    }

    // A second context (a second device) on the same database and options.
    private static TestServices Another(World w) => new(w.Pg.NewContext(), w.S.Options);

    private static async Task<string> Outcome(Func<Task> action)
    {
        try
        {
            await action();
            return "ok";
        }
        catch (PedigreeException ex)
        {
            return ex.Code;
        }
    }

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

    private static Task<long> Scalar(AppDbContext db, string sql) =>
        db.Database.SqlQueryRaw<long>($"SELECT ({sql}) AS \"Value\"").SingleAsync();

    private static Task<long> Count(AppDbContext db, string table) => Scalar(db, $"SELECT count(*) FROM {table}");

    // The books always balance: each lot's sown_count is the sum of its sowing items, and every
    // item has exactly its quantity of seedlings (no plant was deleted by hand in these tests).
    private static async Task AssertBalancedAsync(PostgresTestDb pg, bool seedlingsToo = true)
    {
        await using var db = pg.NewContext();
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM seed_lots l WHERE l.sown_count <> coalesce((SELECT sum(i.quantity) FROM sowing_items i WHERE i.lot_id = l.id), 0)"));
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM sowings s WHERE s.total <> (SELECT sum(i.quantity) FROM sowing_items i WHERE i.sowing_id = s.id)"));
        if (seedlingsToo)
        {
            Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM sowing_items i WHERE i.quantity <> (SELECT count(*) FROM project_items p WHERE p.sowing_item_id = i.id)"));
        }
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) - count(DISTINCT lower(tag)) FROM project_items"));
    }

    private static SowingRequest Req(params (long Lot, int Qty)[] items) => TestServices.SowRequest(items);

    // ---- hostile raw SQL ----

    [PostgresFact]
    public async Task Sowing_tables_refuse_bad_numbers_cross_project_rows_and_deletes_that_would_orphan_a_sowing()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        await w.S.ProjectAsync("u2", "p2");
        var foreignFounder = await w.S.FounderAsync("p2");
        var made = await w.S.Sowings.SowAsync("p1", Req((w.Lots[0], 4)));
        await using var db = pg.NewContext();
        var item = await db.SowingItems.AsNoTracking().SingleAsync(i => i.SowingId == made.Id);
        var otherLot = w.Lots[1];
        var populationId = made.Populations[0].Id;
        var request = Guid.NewGuid();

        // Numbers the services would refuse.
        Assert.Equal(Check, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowings (project_id, sown_on, total, client_request_id) VALUES ('p1', current_date, 0, {request})")));
        Assert.Equal(Check, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowings (project_id, sown_on, total, client_request_id) VALUES ('p1', current_date, 1001, {request})")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowings (project_id, sown_on, total, client_request_id) VALUES ('no-such-project', current_date, 5, {request})")));
        Assert.Equal(Unique, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowings (project_id, sown_on, total, client_request_id) SELECT 'p1', current_date, 5, client_request_id FROM sowings")));
        Assert.Equal(Check, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowing_items (project_id, sowing_id, lot_id, quantity) VALUES ('p1', {made.Id}, {otherLot}, 0)")));
        Assert.Equal(Check, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowing_items (project_id, sowing_id, lot_id, quantity) VALUES ('p1', {made.Id}, {otherLot}, 1001)")));
        Assert.Equal(Unique, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowing_items (project_id, sowing_id, lot_id, quantity) VALUES ('p1', {made.Id}, {w.Lots[0]}, 1)")));

        // Rows that point into another project.
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowing_items (project_id, sowing_id, lot_id, quantity) VALUES ('p2', {made.Id}, {otherLot}, 1)")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"INSERT INTO sowing_populations (project_id, sowing_id, population_id, created_population, created_line) VALUES ('p2', {made.Id}, {w.Pop}, false, false)")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"UPDATE project_items SET sowing_item_id = {item.Id} WHERE plant_id = {foreignFounder.PlantId}")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"UPDATE project_items SET sowing_item_id = 987654321 WHERE plant_id = {w.Plants[0].PlantId}")));

        // Deletes that would leave a sowing without what it points at.
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM seed_lots WHERE id = {w.Lots[0]}")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM sowings WHERE id = {made.Id}")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM sowing_items WHERE id = {item.Id}")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM populations WHERE id = {populationId}")));
        Assert.Equal(ForeignKey, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM lines WHERE id = {made.Populations[0].LineId}")));
        Assert.Equal(4L, await Scalar(db, $"SELECT count(*) FROM project_items WHERE sowing_item_id = {item.Id}"));

        // The project cascade still takes everything in one statement.
        Assert.Null(await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM projects WHERE project_id = 'p1'")));
        Assert.Equal((0L, 0L, 0L), (await Count(db, "sowings"), await Count(db, "sowing_items"), await Count(db, "sowing_populations")));
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM project_items WHERE project_id = 'p1'"));
    }

    // ---- several devices ----

    [PostgresFact]
    public async Task Three_devices_sowing_one_lot_never_sow_more_than_it_holds()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg, seeds: 10);

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => Task.Run(async () =>
        {
            try
            {
                await Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 4)));
                return "ok";
            }
            catch (PedigreeException ex)
            {
                return ex.Code + "|" + ex.Message;
            }
        })));

        Assert.Equal(2, outcomes.Count(o => o == "ok"));
        Assert.Equal("over_sown|Only 2 seeds left.", Assert.Single(outcomes.Where(o => o != "ok")));
        await using var db = pg.NewContext();
        Assert.Equal(8L, await Scalar(db, $"SELECT sown_count FROM seed_lots WHERE id = {w.Lots[0]}"));
        Assert.Equal(8L, await Scalar(db, "SELECT count(*) FROM project_items WHERE sowing_item_id IS NOT NULL"));
        await AssertBalancedAsync(pg);
    }

    [PostgresFact]
    public async Task Three_devices_each_taking_a_part_all_succeed_with_distinct_consecutive_tags()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg, seeds: 10);

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 3)))))));

        Assert.All(outcomes, o => Assert.Equal("ok", o));
        await using var db = pg.NewContext();
        var tags = await db.ProjectItems.AsNoTracking().Where(i => i.SowingItemId != null).Select(i => i.Tag).OrderBy(t => t).ToListAsync();
        Assert.Equal(9, tags.Count);
        Assert.Equal(9, tags.Distinct().Count());
        // 3 F1 plants came first; the nine seedlings take the next nine numbers, whatever order the devices ran in.
        Assert.Equal(Enumerable.Range(4, 9).Select(n => n.ToString("000")), tags.Select(t => t[^3..]));
        Assert.Equal(13L, await Scalar(db, "SELECT next_seq FROM lines WHERE name = 'Roma'"));
        Assert.Equal(1L, await Scalar(db, "SELECT count(*) FROM populations WHERE kind = 'S'"));
        await AssertBalancedAsync(pg);
    }

    [PostgresFact]
    public async Task The_same_request_id_in_parallel_makes_one_sowing_and_replays_the_rest()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var request = Req((w.Lots[0], 5));

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(() => Another(w).Sowings.SowAsync("p1", request))));

        Assert.Equal(1, results.Count(r => !r.Replayed));
        Assert.Equal(3, results.Count(r => r.Replayed));
        Assert.Single(results.Select(r => r.Id).Distinct());
        await using var db = pg.NewContext();
        Assert.Equal(1L, await Count(db, "sowings"));
        Assert.Equal(5L, await Scalar(db, "SELECT count(*) FROM project_items WHERE sowing_item_id IS NOT NULL"));
        await AssertBalancedAsync(pg);
    }

    [PostgresFact]
    public async Task Two_undos_at_once_give_one_success_and_one_not_found()
    {
        for (var round = 0; round < 4; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg);
            var made = await w.S.Sowings.SowAsync("p1", Req((w.Lots[0], 4), (w.Lots[1], 3)));

            var results = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => Task.Run(async () =>
            {
                try { return await Another(w).Sowings.UndoAsync("p1", made.Id) ? "204" : "404"; }
                catch (PedigreeException ex) { return ex.Code; }
            })));

            Assert.Equal(1, results.Count(r => r == "204"));
            Assert.Equal(2, results.Count(r => r == "404"));
            await using var db = pg.NewContext();
            Assert.Equal(0L, await Scalar(db, "SELECT coalesce(sum(sown_count), 0) FROM seed_lots"));
            Assert.Equal(0L, await Count(db, "sowings"));
            await AssertBalancedAsync(pg);
        }
    }

    // ---- undo against what blocks it ----

    // Starts the undo and one insert that would make it wrong at the same moment, many times. Whatever the
    // order, an insert that was accepted must never be lost: undo then must have been refused, and the
    // plant and its data are still there. An undo that went through must have left no such row behind.
    private static async Task RaceUndoAgainstAsync(string kind)
    {
        for (var round = 0; round < 10; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg);
            var made = await w.S.Sowings.SowAsync("p1", Req((w.Lots[0], 3)));
            await using var seed = pg.NewContext();
            var plants = await seed.ProjectItems.AsNoTracking().Where(i => i.SowingItemId != null).OrderBy(i => i.Tag).ToListAsync();
            var target = plants[1];
            var trait = await w.S.AddTraitAsync("p1", "Height", TraitTypes.Number);
            var gate = new TaskCompletionSource();

            var undo = Task.Run(async () =>
            {
                await gate.Task;
                return await Outcome(async () => await Another(w).Sowings.UndoAsync("p1", made.Id));
            });
            var insert = Task.Run(async () =>
            {
                await gate.Task;
                var s = Another(w);
                try
                {
                    switch (kind)
                    {
                        case "observation":
                            return await s.Observations.CreateAsync("p1", target.PlantId, new CreateObservationsRequest
                            {
                                Items = new() { new ObservationInput { TraitId = trait.Id, Value = JsonDocument.Parse("12.5").RootElement.Clone() } },
                            }) is not null;
                        case "decision":
                            return await s.Selection.SetDecisionAsync("p1", target.PopulationId, target.PlantId, new SetDecisionRequest { Decision = "keep" }) is not null;
                        case "child":
                            await s.Plants.CreateAsync("p1", new CreatePlantsRequest
                            { MotherPlantId = target.PlantId, FatherPlantId = target.PlantId, Season = "Summer", Year = 2028 });
                            return true;
                        default:
                            await s.Db.Database.ExecuteSqlAsync($@"INSERT INTO pollinations (project_id, mother_plant_id, father_plant_id, is_self, pollinated_on)
                                VALUES ('p1', {target.PlantId}, {target.PlantId}, true, current_date)");
                            return true;
                    }
                }
                catch (Exception)
                {
                    return false;
                }
            });
            gate.SetResult();
            var undoOutcome = await undo;
            var inserted = await insert;

            await using var db = pg.NewContext();
            var plantsLeft = await Scalar(db, "SELECT count(*) FROM project_items WHERE sowing_item_id IS NOT NULL");
            var rows = kind switch
            {
                "observation" => await Scalar(db, $"SELECT count(*) FROM plant_observations WHERE plant_id = '{target.PlantId}'"),
                "decision" => await Scalar(db, $"SELECT count(*) FROM selection_decisions WHERE plant_id = '{target.PlantId}'"),
                "child" => await Scalar(db, $"SELECT count(*) FROM project_items WHERE plant_mother_id = '{target.PlantId}'"),
                _ => await Scalar(db, $"SELECT count(*) FROM pollinations WHERE mother_plant_id = '{target.PlantId}'"),
            };

            if (undoOutcome == "ok")
            {
                Assert.False(inserted, $"{kind}: the undo went through but the insert was accepted too");
                Assert.Equal(0L, plantsLeft);
                Assert.Equal(0L, rows);
                Assert.Equal(0L, await Scalar(db, "SELECT coalesce(sum(sown_count), 0) FROM seed_lots"));
            }
            else
            {
                Assert.Equal(PedigreeCodes.UndoBlocked, undoOutcome);
                Assert.True(inserted, $"{kind}: the undo was refused but nothing was inserted");
                Assert.Equal(3L, plantsLeft);
                Assert.Equal(1L, rows);
                Assert.Equal(3L, await Scalar(db, "SELECT sum(sown_count) FROM seed_lots"));
            }
            await AssertBalancedAsync(pg, seedlingsToo: undoOutcome != "ok" || plantsLeft == 0);
        }
    }

    [PostgresFact] public Task Undo_against_an_observation_never_loses_the_observation() => RaceUndoAgainstAsync("observation");
    [PostgresFact] public Task Undo_against_a_decision_never_loses_the_decision() => RaceUndoAgainstAsync("decision");
    [PostgresFact] public Task Undo_against_a_child_never_loses_the_child() => RaceUndoAgainstAsync("child");
    [PostgresFact] public Task Undo_against_a_pollination_never_loses_the_pollination() => RaceUndoAgainstAsync("pollination");

    // Undo deletes the population it created once it is empty, and that delete cascades to plants.
    // A plant added to that population by another writer whose transaction is still open when undo
    // runs (it holds only a key-share lock on the population) must never go with it. This forces that
    // order: the insert is open, undo starts and waits on it, then the insert commits. Undo must then
    // see the plant and keep the population. (Undo first is the plain case: the insert then finds
    // no population and is refused.) Without undo's row locks this test loses the plant.
    [PostgresFact]
    public async Task Undo_waiting_on_a_plant_being_added_to_its_new_population_keeps_the_plant_and_the_population()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var made = await w.S.Sowings.SowAsync("p1", Req((w.Lots[0], 3)));
        var population = Assert.Single(made.Populations);
        Assert.True(population.Created);

        await using var other = pg.NewContext();
        await using var open = await other.Database.BeginTransactionAsync();
        await other.Database.ExecuteSqlAsync($@"INSERT INTO project_items (plant_id, project_id, tag, population_id)
            VALUES ('hand1', 'p1', 'HAND-1', {population.Id})");

        var undo = Task.Run(async () => await Another(w).Sowings.UndoAsync("p1", made.Id));

        // Wait until undo is blocked on the open insert's lock, then let the insert commit.
        await using (var watch = pg.NewContext())
        {
            var waited = false;
            for (var i = 0; i < 200 && !waited; i++)
            {
                waited = await Scalar(watch, "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'") > 0;
                if (!waited) await Task.Delay(50);
            }
            Assert.True(waited, "undo never waited on the open insert");
        }
        await open.CommitAsync();

        Assert.True(await undo);
        await using var db = pg.NewContext();
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM project_items WHERE sowing_item_id IS NOT NULL"));
        Assert.Equal(1L, await Scalar(db, "SELECT count(*) FROM project_items WHERE plant_id = 'hand1'"));
        Assert.Equal(1L, await Scalar(db, $"SELECT count(*) FROM populations WHERE id = {population.Id}"));
        Assert.Equal(0L, await Count(db, "sowings"));
        await AssertBalancedAsync(pg);
    }

    // ---- lock order ----

    [PostgresFact]
    public async Task Two_devices_sowing_the_same_lots_in_opposite_order_never_deadlock()
    {
        for (var round = 0; round < 6; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg, plants: 4, seeds: 50);

            var outcomes = await Task.WhenAll(
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 3), (w.Lots[1], 3), (w.Lots[2], 3), (w.Lots[3], 3))))),
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[3], 2), (w.Lots[2], 2), (w.Lots[1], 2), (w.Lots[0], 2))))));

            Assert.All(outcomes, o => Assert.Equal("ok", o));
            await using var db = pg.NewContext();
            Assert.Equal(20L, await Scalar(db, "SELECT sum(sown_count) FROM seed_lots"));
            await AssertBalancedAsync(pg);
        }
    }

    [PostgresFact]
    public async Task Sowings_across_two_lines_in_opposite_order_lock_the_counters_in_line_order_and_never_deadlock()
    {
        for (var round = 0; round < 6; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg, plants: 2, seeds: 50);
            var c = await w.S.FounderAsync("p1");
            var d = await w.S.FounderAsync("p1");
            var cherry = await w.S.CrossAsync("p1", c, d, "Cherry", count: 2);
            await w.S.KeepAsync("p1", cherry.Plants[0].PopulationId, cherry.Plants.ToArray());
            var pol = (await w.S.SelfAsync("p1", cherry.Plants[0].PopulationId, cherry.Plants.Take(1), on: new DateOnly(2026, 5, 1))).Pollinations[0];
            var cherryLot = (await w.S.Pollinations.AddLotAsync("p1", pol.Id, new SeedLotRequest { SeedCount = 50 }))!.LotId!.Value;

            var outcomes = await Task.WhenAll(
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 3), (cherryLot, 3))))),
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((cherryLot, 2), (w.Lots[1], 2))))),
                Task.Run(() => Outcome(() => w.S.Plants.CreateAsync("p1", new CreatePlantsRequest
                { MotherPlantId = w.Plants[0].PlantId, FatherPlantId = w.Plants[0].PlantId, Season = "Autumn", Year = 2027, Count = 2 }))));

            Assert.All(outcomes, o => Assert.Equal("ok", o));
            await using var db = pg.NewContext();
            Assert.Equal(0L, await Scalar(db, "SELECT count(*) - count(DISTINCT lower(tag)) FROM project_items"));
            Assert.Equal(10L, await Scalar(db, "SELECT sum(sown_count) FROM seed_lots"));
            await AssertBalancedAsync(pg, seedlingsToo: false);
        }
    }

    // ---- a sow against a change to what it uses ----

    [PostgresFact]
    public async Task A_sow_against_a_count_edit_never_leaves_more_sown_than_counted()
    {
        for (var round = 0; round < 6; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg, seeds: 20);
            var lot = (await w.S.SeedLots.GetAsync("p1", w.Lots[0]))!;

            var results = await Task.WhenAll(
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 10))))),
                Task.Run(() => Outcome(async () => await Another(w).SeedLots.UpdateAsync("p1", w.Lots[0], new SeedLotUpdateRequest
                { SeedCount = 5, HarvestedOn = lot.HarvestedOn, Version = lot.Version }))));

            await using var db = pg.NewContext();
            var row = await db.SeedLots.AsNoTracking().SingleAsync(l => l.Id == w.Lots[0]);
            if (results[0] == "ok")
            {
                Assert.Equal(10, row.SownCount);
                Assert.Contains(results[1], new[] { PedigreeCodes.BelowSown, PedigreeCodes.VersionConflict });
                Assert.Equal(20, row.SeedCount);
            }
            else
            {
                Assert.Equal("ok", results[1]);
                Assert.Equal(PedigreeCodes.OverSown, results[0]);
                Assert.Equal((5, 0), (row.SeedCount, row.SownCount));
            }
            await AssertBalancedAsync(pg);
        }
    }

    [PostgresFact]
    public async Task A_sow_against_deleting_the_lot_ends_with_one_of_them_and_a_consistent_database()
    {
        for (var round = 0; round < 6; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg);

            var results = await Task.WhenAll(
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 5))))),
                Task.Run(() => Outcome(async () => await Another(w).SeedLots.DeleteAsync("p1", w.Lots[0]))));

            await using var db = pg.NewContext();
            if (results[0] == "ok")
            {
                Assert.Equal(PedigreeCodes.HasSowings, results[1]);
                Assert.Equal(1L, await Scalar(db, $"SELECT count(*) FROM seed_lots WHERE id = {w.Lots[0]}"));
            }
            else
            {
                Assert.Equal(PedigreeCodes.LotNotFound, results[0]);
                Assert.Equal("ok", results[1]);
                Assert.Equal(0L, await Scalar(db, $"SELECT count(*) FROM seed_lots WHERE id = {w.Lots[0]}"));
                Assert.Equal(0L, await Count(db, "sowings"));
            }
            await AssertBalancedAsync(pg);
        }
    }

    [PostgresFact]
    public async Task A_lot_delete_that_meets_a_foreign_key_answers_409_write_conflict_not_a_database_error()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var made = await w.S.Sowings.SowAsync("p1", Req((w.Lots[0], 2)));
        // A buggy writer: a sowing item points at a lot whose sown_count says nothing was sown, so the
        // service's own guard (sown_count = 0) lets the DELETE run and the foreign key is what stops it.
        await using var db = pg.NewContext();
        await db.Database.ExecuteSqlAsync($@"INSERT INTO sowing_items (project_id, sowing_id, lot_id, quantity) VALUES ('p1', {made.Id}, {w.Lots[2]}, 1)");

        var ex = await Assert.ThrowsAsync<PedigreeException>(() => Another(w).SeedLots.DeleteAsync("p1", w.Lots[2]));

        Assert.Equal((409, "write_conflict"), (ex.StatusCode, ex.Code));
        Assert.DoesNotContain("sowing_items", ex.Message);
        Assert.DoesNotContain("23503", ex.Message);
        Assert.Equal(1L, await Scalar(db, $"SELECT count(*) FROM seed_lots WHERE id = {w.Lots[2]}"));
    }

    [PostgresFact]
    public async Task A_sow_against_deleting_its_parent_plant_ends_consistently()
    {
        for (var round = 0; round < 6; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await NewAsync(pg);

            var results = await Task.WhenAll(
                Task.Run(() => Outcome(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 4))))),
                Task.Run(() => Outcome(async () => await Another(w).Plants.DeleteAsync("p1", w.Plants[0].PlantId, confirm: true))));

            Assert.Equal("ok", results[1]);
            Assert.Contains(results[0], new[] { "ok", PedigreeCodes.ParentRemoved });
            await using var db = pg.NewContext();
            var seedlings = await Scalar(db, "SELECT count(*) FROM project_items WHERE sowing_item_id IS NOT NULL");
            Assert.Equal(results[0] == "ok" ? 4L : 0L, seedlings);
            // Sown seedlings of the deleted plant keep its tag as text.
            Assert.Equal(0L, await Scalar(db, $"SELECT count(*) FROM project_items WHERE plant_mother_id = '{w.Plants[0].PlantId}'"));
            await AssertBalancedAsync(pg);
        }
    }

    // ---- parity with a plain create ----

    [PostgresFact]
    public async Task Sowing_and_create_give_the_same_tags_population_and_line_on_postgres()
    {
        using var pgA = TestDbContextFactory.CreatePostgres();
        using var pgB = TestDbContextFactory.CreatePostgres();
        var a = await NewAsync(pgA);
        var b = await NewAsync(pgB);

        var sown = await a.S.Sowings.SowAsync("p1", Req((a.Lots[0], 5)));
        var created = await b.S.Plants.CreateAsync("p1", new CreatePlantsRequest
        { MotherPlantId = b.Plants[0].PlantId, FatherPlantId = b.Plants[0].PlantId, Season = "Spring", Year = 2027, Count = 5 });

        await using var db = pgA.NewContext();
        var tags = await db.ProjectItems.AsNoTracking().Where(i => i.SowingItemId != null).Select(i => i.Tag).OrderBy(t => t).ToListAsync();
        Assert.Equal(created.Plants.Select(p => p.Tag).OrderBy(t => t), tags);
        Assert.Equal(created.Plants[0].Label, sown.Populations[0].Label);
        Assert.Equal(created.Line.Name, sown.Populations[0].LineName);
    }

    // ---- the randomised invariant ----

    [PostgresFact]
    public async Task Sown_count_equals_the_sum_of_the_items_after_random_parallel_sowings_and_undos()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg, plants: 4, seeds: 40);
        var open = new System.Collections.Concurrent.ConcurrentBag<long>();

        await Task.WhenAll(Enumerable.Range(0, 4).Select(worker => Task.Run(async () =>
        {
            var random = new Random(20261204 + worker);
            for (var step = 0; step < 12; step++)
            {
                if (random.Next(3) == 0 && open.TryTake(out var id))
                {
                    var outcome = await Outcome(async () => await Another(w).Sowings.UndoAsync("p1", id));
                    Assert.Contains(outcome, new[] { "ok", PedigreeCodes.WriteConflict });
                }
                else
                {
                    var chosen = w.Lots.OrderBy(_ => random.Next()).Take(random.Next(1, 4)).Select(l => (l, random.Next(1, 12))).ToArray();
                    try
                    {
                        open.Add((await Another(w).Sowings.SowAsync("p1", Req(chosen))).Id);
                    }
                    catch (PedigreeException ex)
                    {
                        Assert.Contains(ex.Code, new[] { PedigreeCodes.OverSown, PedigreeCodes.WriteConflict });
                    }
                }
            }
        })));

        await AssertBalancedAsync(pg);
        await using var db = pg.NewContext();
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM seed_lots WHERE seed_count IS NOT NULL AND sown_count > seed_count"));
    }

    // ---- scale ----

    private static AppDbContext Counted(PostgresTestDb pg, CommandCounter counter) =>
        new(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);

    private static async Task BulkPlantsAsync(AppDbContext db, int population, int count) =>
        await db.Database.ExecuteSqlAsync($@"INSERT INTO project_items (plant_id, project_id, tag, population_id)
            SELECT 'bp' || g, 'p1', 'BP-' || g, {population} FROM generate_series(1, {count}) g");

    [PostgresFact]
    public async Task Sowing_1000_seedlings_in_a_project_of_15000_plants_takes_a_command_count_that_does_not_grow_with_seedlings_then_undoes_cleanly()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg, plants: 50, seeds: 40);
        await using var setup = pg.NewContext();
        await BulkPlantsAsync(setup, w.Pop, 15_000);
        var before = await Count(setup, "project_items");

        async Task<(SowingDto Sowing, int Commands)> SowAsync(int perLot)
        {
            var counter = new CommandCounter();
            await using var db = Counted(pg, counter);
            var sowing = await new TestServices(db, w.S.Options).Sowings.SowAsync("p1", Req(w.Lots.Select(l => (l, perLot)).ToArray()));
            return (sowing, counter.Count);
        }

        var small = await SowAsync(1);   // 50 seedlings
        var big = await SowAsync(20);    // 1,000 seedlings
        Assert.Equal(50, small.Sowing.Total);
        Assert.Equal(1000, big.Sowing.Total);
        Assert.Equal(before + 1050, await Count(setup, "project_items"));
        // One conditional UPDATE per lot, and a fixed number of reads and writes besides (the seedling inserts go in one batch).
        Assert.True(big.Commands <= small.Commands + 2, $"{big.Commands} commands for 1000 seedlings, {small.Commands} for 50");
        Assert.True(big.Commands <= 50 + 40, $"{big.Commands} commands");

        var undoCounter = new CommandCounter();
        await using (var db = Counted(pg, undoCounter))
        {
            Assert.True(await new TestServices(db, w.S.Options).Sowings.UndoAsync("p1", big.Sowing.Id));
        }
        Assert.True(undoCounter.Count <= 50 + 30, $"{undoCounter.Count} commands to undo");
        Assert.Equal(before + 50, await Count(setup, "project_items"));
        Assert.Equal(50L, await Scalar(setup, "SELECT sum(sown_count) FROM seed_lots"));
        await AssertBalancedAsync(pg);
    }

    [PostgresFact]
    public async Task Sowing_1000_at_19500_plants_is_refused_and_nothing_is_written_while_500_still_fit()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg, plants: 3, seeds: 2000);
        await using var setup = pg.NewContext();
        var existing = await Count(setup, "project_items");
        await BulkPlantsAsync(setup, w.Pop, (int)(19_500 - existing));
        Assert.Equal(19_500L, await Count(setup, "project_items"));
        var counter = await Scalar(setup, "SELECT next_seq FROM lines WHERE name = 'Roma'");

        var ex = await Assert.ThrowsAsync<PedigreeException>(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 1000))));

        Assert.Equal(PedigreeCodes.QuotaExceeded, ex.Code);
        Assert.Equal(19_500L, await Count(setup, "project_items"));
        Assert.Equal((0L, 0L, 0L), (await Count(setup, "sowings"), await Count(setup, "sowing_items"), await Count(setup, "sowing_populations")));
        Assert.Equal(0L, await Scalar(setup, "SELECT sum(sown_count) FROM seed_lots"));
        Assert.Equal(0L, await Scalar(setup, "SELECT count(*) FROM populations WHERE kind = 'S'"));
        Assert.Equal(counter, await Scalar(setup, "SELECT next_seq FROM lines WHERE name = 'Roma'"));

        // Exactly up to the cap works, one more does not.
        await Another(w).Sowings.SowAsync("p1", Req((w.Lots[0], 500)));
        Assert.Equal(20_000L, await Count(setup, "project_items"));
        await Assert.ThrowsAsync<PedigreeException>(() => Another(w).Sowings.SowAsync("p1", Req((w.Lots[1], 1))));
        await AssertBalancedAsync(pg);
    }

    [PostgresFact]
    public async Task An_Inventory_page_with_founder_selfs_and_sibling_lines_takes_a_constant_number_of_commands()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg, plants: 2);
        // Founders selfed (their placement needs the sibling lines), several of them.
        var founders = new List<PlantDto>();
        for (var i = 0; i < 30; i++) founders.Add(await w.S.FounderAsync("p1"));
        var founderPop = founders[0].PopulationId;
        await w.S.KeepAsync("p1", founderPop, founders.ToArray());
        await w.S.SelfAsync("p1", founderPop, founders, on: new DateOnly(2026, 5, 1));

        async Task<int> CommandsAsync(int pageSize)
        {
            var counter = new CommandCounter();
            await using var db = Counted(pg, counter);
            // Pollinations with no lot yet: all founder selfs, so every row needs the sibling lines.
            var page = await new SeedLotService(db, Microsoft.Extensions.Options.Options.Create(new SeedsBank.Server.Services.Pedigree.PedigreeOptions())).GetInventoryAsync("p1", new SeedLotQuery { PageSize = pageSize, Status = "notHarvested" });
            Assert.Equal(pageSize, page.Items.Count);
            Assert.All(page.Items, i => Assert.NotNull(i.Becomes));
            return counter.Count;
        }

        var small = await CommandsAsync(2);
        var big = await CommandsAsync(30);
        Assert.Equal(small, big);
        Assert.InRange(big, 4, 9);
    }
}
