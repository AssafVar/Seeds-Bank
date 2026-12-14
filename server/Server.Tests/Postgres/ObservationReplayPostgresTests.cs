using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Replay-safe observations against a real Postgres: the AddObservationClientId migration and its partial
// unique index, and many requests carrying the same client id at once. Needs Postgres.
public class ObservationReplayPostgresTests
{
    private const string Before = "20261213214031_AddStorageDeletionOutbox";
    private const string Migration = "20261214203230_AddObservationClientId";

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    private static async Task<string> SqlStateOf(AppDbContext db, string sql)
    {
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql));
        return (ex as PostgresException ?? ex.InnerException as PostgresException)!.SqlState;
    }

    private sealed record World(PostgresTestDb Pg, TestServices S, string P, PlantDto Plant, TraitDto Weight);

    private static async Task<World> NewAsync(PostgresTestDb pg)
    {
        var s = new TestServices(pg.NewContext());
        var p = await s.ProjectAsync("u1", "p1");
        var plant = await s.FounderAsync(p);
        var weight = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Weight", Type = "number" });
        return new World(pg, s, p, plant, weight);
    }

    // One request: its own context (and connection) and service.
    private static ObservationService Another(PostgresTestDb pg) => new(pg.NewContext());

    private static SyncObservationItem Item(World w, Guid id, string value) => new()
    {
        ClientId = id,
        PlantId = w.Plant.PlantId,
        TraitId = Obs.J(w.Weight.Id.ToString()),
        Value = Obs.J(value),
        ObservedOn = Obs.J("\"2026-12-10\""),
    };

    private static string Insert(string project, string plant, int trait, string? clientId) =>
        "INSERT INTO plant_observations (project_id, plant_id, trait_id, numeric_value, observed_on, source, confirmed, client_id) " +
        $"VALUES ('{project}', '{plant}', {trait}, 1, '2026-12-10', 'typed', true, {(clientId is null ? "NULL" : $"'{clientId}'")})";

    // ---- the migration ----

    [PostgresFact]
    public async Task The_migration_adds_a_nullable_column_and_a_partial_unique_index_and_goes_down_and_up_without_losing_rows()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        await w.S.Observations.CreateAsync(w.P, w.Plant.PlantId, new CreateObservationsRequest
        {
            Items = { Obs.Number(w.Weight.Id, 5), Obs.Number(w.Weight.Id, 6) },
        });
        await using var db = pg.NewContext();
        var rows = string.Join("|", await Query<string>(db, "SELECT numeric_value::text || ',' || created_at::text AS \"Value\" FROM plant_observations ORDER BY id"));
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM pg_indexes WHERE indexname = 'IX_plant_observations_project_id_client_id'")).Single());
        var def = (await Query<string>(db, "SELECT indexdef AS \"Value\" FROM pg_indexes WHERE indexname = 'IX_plant_observations_project_id_client_id'")).Single();
        Assert.Contains("UNIQUE", def);
        Assert.Contains("WHERE (client_id IS NOT NULL)", def);

        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'plant_observations' AND column_name = 'client_id'")).Single());
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM pg_indexes WHERE indexname = 'IX_plant_observations_project_id_client_id'")).Single());
        Assert.Equal(rows, string.Join("|", await Query<string>(db, "SELECT numeric_value::text || ',' || created_at::text AS \"Value\" FROM plant_observations ORDER BY id")));

        await migrator.MigrateAsync(Migration);
        Assert.Equal(rows, string.Join("|", await Query<string>(db, "SELECT numeric_value::text || ',' || created_at::text AS \"Value\" FROM plant_observations ORDER BY id")));
        Assert.Equal(2L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM plant_observations WHERE client_id IS NULL")).Single());
        Assert.Equal("YES", (await Query<string>(db, "SELECT is_nullable AS \"Value\" FROM information_schema.columns WHERE table_name = 'plant_observations' AND column_name = 'client_id'")).Single());
        Assert.False(db.Database.HasPendingModelChanges());
    }

    // ---- the index ----

    [PostgresFact]
    public async Task The_index_allows_many_null_ids_refuses_a_repeat_in_one_project_and_allows_the_same_id_in_another()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        await w.S.ProjectAsync("u2", "p2");
        var theirPlant = await w.S.FounderAsync("p2");
        var theirTrait = await w.S.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Weight", Type = "number" });
        await using var db = pg.NewContext();
        var id = Guid.NewGuid().ToString();

        await db.Database.ExecuteSqlRawAsync(Insert("p1", w.Plant.PlantId, w.Weight.Id, null));
        await db.Database.ExecuteSqlRawAsync(Insert("p1", w.Plant.PlantId, w.Weight.Id, null));
        await db.Database.ExecuteSqlRawAsync(Insert("p1", w.Plant.PlantId, w.Weight.Id, id));
        Assert.Equal("23505", await SqlStateOf(db, Insert("p1", w.Plant.PlantId, w.Weight.Id, id)));
        await db.Database.ExecuteSqlRawAsync(Insert("p2", theirPlant.PlantId, theirTrait.Id, id));

        Assert.Equal(4L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM plant_observations")).Single());
    }

    // ---- many requests at once ----

    [PostgresFact]
    public async Task Eight_parallel_syncs_of_the_same_item_store_one_row_one_created_and_seven_replays()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var id = Guid.NewGuid();

        var answers = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(async () =>
            await Another(pg).SyncAsync(w.P, new SyncObservationsRequest { Items = { Item(w, id, "5") } }))));

        var statuses = answers.Select(a => a.Results.Single().Status).ToList();
        Assert.Equal(1, statuses.Count(s => s == "created"));
        Assert.Equal(7, statuses.Count(s => s == "replayed"));
        Assert.Single(answers.Select(a => a.Results.Single().Observation!.Id).Distinct());
        await using var db = pg.NewContext();
        Assert.Equal(1, await db.PlantObservations.CountAsync(o => o.ClientId == id));
    }

    [PostgresFact]
    public async Task Eight_parallel_typed_creates_with_the_same_client_id_store_one_row_and_answer_201_once_and_200_otherwise()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var id = Guid.NewGuid();

        var answers = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(async () =>
        {
            var input = Obs.Number(w.Weight.Id, 5);
            input.ClientId = id;
            return await Another(pg).CreateBatchAsync(w.P, w.Plant.PlantId, new CreateObservationsRequest { Items = { input } });
        })));

        Assert.Equal(1, answers.Count(a => !a!.AllReplayed));
        Assert.Equal(7, answers.Count(a => a!.AllReplayed));
        Assert.Single(answers.Select(a => a!.Items[0].Id).Distinct());
        await using var db = pg.NewContext();
        Assert.Equal(1, await db.PlantObservations.CountAsync(o => o.ClientId == id));
    }

    [PostgresFact]
    public async Task Parallel_syncs_with_overlapping_batches_store_every_distinct_item_once()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var ids = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid()).ToList();

        // Every request sends all twenty, in a different order.
        var answers = await Task.WhenAll(Enumerable.Range(0, 6).Select(n => Task.Run(async () =>
            await Another(pg).SyncAsync(w.P, new SyncObservationsRequest
            {
                Items = ids.Select((id, i) => (id, i)).OrderBy(x => (x.i * 7 + n) % 20).Select(x => Item(w, x.id, x.i.ToString())).ToList(),
            }))));

        Assert.All(answers.SelectMany(a => a.Results), r => Assert.True(r.Status is "created" or "replayed"));
        Assert.Equal(20, answers.SelectMany(a => a.Results).Count(r => r.Status == "created"));
        await using var db = pg.NewContext();
        Assert.Equal(20, await db.PlantObservations.CountAsync(o => o.ClientId != null));
    }

    [PostgresFact]
    public async Task A_replay_racing_with_the_same_id_for_a_different_value_never_overwrites_the_stored_row()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var id = Guid.NewGuid();
        var values = new[] { "1", "2", "3", "4", "5", "6" };

        var answers = await Task.WhenAll(values.Select(v => Task.Run(async () =>
            await Another(pg).SyncAsync(w.P, new SyncObservationsRequest { Items = { Item(w, id, v) } }))));

        var statuses = answers.Select(a => a.Results.Single().Status).ToList();
        Assert.Equal(1, statuses.Count(s => s == "created"));
        Assert.All(answers.Where(a => a.Results.Single().Status == "rejected"), a => Assert.Equal("client_id_conflict", a.Results.Single().Code));
        await using var db = pg.NewContext();
        Assert.Equal(1, await db.PlantObservations.CountAsync(o => o.ClientId == id));
    }

    [PostgresFact]
    public async Task A_plant_deleted_while_a_sync_runs_gives_a_rejection_or_a_clean_save_never_a_failure()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var keep = await w.S.FounderAsync(w.P);

        var sync = Task.Run(async () => await Another(pg).SyncAsync(w.P, new SyncObservationsRequest
        {
            Items = Enumerable.Range(0, 30).Select(i => Item(w, Guid.NewGuid(), i.ToString())).ToList(),
        }));
        var delete = Task.Run(async () => await new TestServices(pg.NewContext()).Plants.DeleteAsync(w.P, w.Plant.PlantId, true));

        var answer = await sync;
        await delete;

        Assert.All(answer.Results, r => Assert.True(r.Status == "created" || (r.Status == "rejected" && r.Code == "plant_not_found")));
        await using var db = pg.NewContext();
        Assert.Equal(0, await db.PlantObservations.CountAsync(o => o.PlantId == w.Plant.PlantId));
        Assert.NotNull(keep);
    }

    // ---- the bundle ----

    private sealed class Counter : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
    {
        public int Count { get; private set; }

        public override async ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
            System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData,
            Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Count++;
            return await base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    private static async Task<(int Queries, OfflineBundleDto Bundle)> BundleAsync(PostgresTestDb pg, string project, int population, int pageSize)
    {
        var counter = new Counter();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
        var bundle = (await new OfflineBundleService(db).GetBundleAsync(project, population, 1, pageSize))!;
        return (counter.Count, bundle);
    }

    [PostgresFact]
    public async Task The_bundle_takes_the_same_number_of_queries_for_thirty_plants_and_for_three_hundred()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var plants = new List<PlantDto> { w.Plant };
        for (var i = 0; i < 29; i++) plants.Add(await w.S.FounderAsync(w.P));
        var colour = await w.S.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "Red", "Yellow" } });
        foreach (var plant in plants)
        {
            await w.S.Observations.CreateAsync(w.P, plant.PlantId, new CreateObservationsRequest
            {
                Items = { Obs.Number(w.Weight.Id, 3), Obs.Option(colour.Id, colour.Options[0].Id) },
            });
        }
        var small = await BundleAsync(pg, w.P, plants[0].PopulationId, 500);

        await using (var db = pg.NewContext())
        {
            var s = new TestServices(db);
            for (var i = 0; i < 270; i++)
            {
                db.ProjectItems.Add(new SeedsBank.Server.Models.ProjectItem
                {
                    ProjectId = w.P, PlantId = Guid.NewGuid().ToString("N"), Tag = $"BULK-{i:000}", PopulationId = plants[0].PopulationId,
                });
            }
            await db.SaveChangesAsync();
            Assert.NotNull(s);
        }
        var large = await BundleAsync(pg, w.P, plants[0].PopulationId, 500);

        Assert.Equal(30, small.Bundle.Plants.Items.Count);
        Assert.Equal(300, large.Bundle.Plants.Items.Count);
        Assert.Equal(small.Queries, large.Queries);
        Assert.True(large.Queries <= 7, $"{large.Queries} queries");
        Assert.Equal(2, small.Bundle.Plants.Items[0].Traits.Count);
    }
}
