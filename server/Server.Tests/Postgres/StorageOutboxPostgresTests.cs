using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// The storage outbox against a real Postgres: the trigger that queues a deleted photo's two objects, whichever
// way the row goes, the worker and the sweep on top of it, the migration, and one query for the page's photo counts.
public class StorageOutboxPostgresTests
{
    private const string Before = "20261213185952_AddPlantPhotos";
    private const string Migration = "20261213214031_AddStorageDeletionOutbox";

    // Counts every SELECT the context runs, sync or async.
    private sealed class AllCommandCounter : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
    {
        public List<string> Sql { get; } = new();
        public override Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> ReaderExecuting(System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData, Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result)
        { Sql.Add(command.CommandText); return result; }
        public override ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(System.Data.Common.DbCommand command, Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData, Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result, CancellationToken cancellationToken = default)
        { Sql.Add(command.CommandText); return ValueTask.FromResult(result); }
    }

    private sealed record World(PostgresTestDb Pg, TestServices S, FakeFileStorage Storage, PlantDto Plant, PlantDto Other);

    private static async Task<World> NewAsync(PostgresTestDb pg)
    {
        var s = new TestServices(pg.NewContext());
        await s.ProjectAsync("u1", "p1");
        return new World(pg, s, new FakeFileStorage(), await s.FounderAsync("p1"), await s.FounderAsync("p1"));
    }

    // A photo row and its two stored objects, written directly (no service).
    private static async Task<(Guid Id, string Object, string Thumb)> AddAsync(World w, PlantDto plant, string project = "p1", DateTime? createdAt = null)
    {
        var id = Guid.NewGuid();
        var key = $"plant-photos/u1/{plant.PlantId}/{id:N}";
        await using var db = w.Pg.NewContext();
        db.PlantPhotos.Add(new PlantPhoto
        {
            ProjectId = project, PhotoId = id, PlantId = plant.PlantId, TakenOn = new DateOnly(2026, 6, 1),
            ObjectKey = key + ".jpg", ThumbKey = key + "-t.jpg", Width = 10, Height = 10, Bytes = 100, CreatedAt = createdAt ?? DateTime.UtcNow,
        });
        await db.SaveChangesAsync();
        w.Storage.Objects[key + ".jpg"] = new FakeFileStorage.StoredObject(new byte[] { 1 }, "image/jpeg");
        w.Storage.Objects[key + "-t.jpg"] = new FakeFileStorage.StoredObject(new byte[] { 1 }, "image/jpeg");
        return (id, key + ".jpg", key + "-t.jpg");
    }

    private static async Task<List<string>> QueuedAsync(PostgresTestDb pg)
    {
        await using var db = pg.NewContext();
        return await db.StorageDeletions.AsNoTracking().Select(d => d.ObjectKey).OrderBy(k => k).ToListAsync();
    }

    private static StorageCleaner Cleaner(World w, StorageCleanupOptions? options = null, TimeProvider? clock = null) =>
        new(w.Pg.NewContext(), w.Storage, Options.Create(options ?? new StorageCleanupOptions()), NullLogger<StorageCleaner>.Instance, clock ?? TimeProvider.System);

    // ---- the trigger ----

    [PostgresFact]
    public async Task Deleting_a_photo_row_by_any_route_queues_both_keys_in_the_same_transaction()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var viaService = await AddAsync(w, w.Plant);
        var viaSql = await AddAsync(w, w.Plant);
        var viaBulk = await AddAsync(w, w.Plant);

        var service = new PlantPhotoService(pg.NewContext(), w.Storage, null!, Options.Create(new PedigreeOptions()),
            Options.Create(new PhotoOptions()), NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());
        Assert.True(await service.DeleteAsync("p1", w.Plant.PlantId, viaService.Id));
        await using (var db = pg.NewContext())
        {
            await db.Database.ExecuteSqlRawAsync($"DELETE FROM plant_photos WHERE photo_id = '{viaSql.Id}'");
            // The bulk delete that sowing undo uses: EF sends one DELETE and never loads the rows.
            await db.PlantPhotos.Where(p => p.PhotoId == viaBulk.Id).ExecuteDeleteAsync();
        }

        var expected = new[] { viaService.Object, viaService.Thumb, viaSql.Object, viaSql.Thumb, viaBulk.Object, viaBulk.Thumb }.OrderBy(k => k);
        Assert.Equal(expected, await QueuedAsync(pg));
    }

    [PostgresFact]
    public async Task A_rolled_back_delete_queues_nothing()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        await AddAsync(w, w.Plant);

        await using (var db = pg.NewContext())
        {
            await using var transaction = await db.Database.BeginTransactionAsync();
            await db.Database.ExecuteSqlRawAsync("DELETE FROM plant_photos");
            await transaction.RollbackAsync();
        }

        Assert.Empty(await QueuedAsync(pg));
        Assert.Equal(1, await pg.NewContext().PlantPhotos.CountAsync());
    }

    [PostgresFact]
    public async Task Deleting_a_plant_a_project_or_a_whole_project_item_set_queues_every_photo_it_takes_with_it()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var kept = await AddAsync(w, w.Other);
        var one = await AddAsync(w, w.Plant);
        var two = await AddAsync(w, w.Plant);

        var plants = new PlantService(pg.NewContext(), new LineService(pg.NewContext(), Options.Create(new PedigreeOptions())), Options.Create(new PedigreeOptions()));
        Assert.Equal(DeletePlantStatus.Deleted, (await plants.DeleteAsync("p1", w.Plant.PlantId, confirm: false)).Status);

        Assert.Equal(new[] { one.Object, one.Thumb, two.Object, two.Thumb }.OrderBy(k => k), await QueuedAsync(pg));

        // The project's own cascade (every plant of it goes) queues the rest.
        await using var db = pg.NewContext();
        await db.Database.ExecuteSqlRawAsync("DELETE FROM project_items WHERE project_id = 'p1'");
        Assert.Equal(new[] { kept.Object, kept.Thumb, one.Object, one.Thumb, two.Object, two.Thumb }.OrderBy(k => k), await QueuedAsync(pg));
    }

    [PostgresFact]
    public async Task Clearing_a_photos_trait_link_or_editing_it_queues_nothing()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var trait = await w.S.AddTraitAsync("p1", "Leaf", "text");
        var photo = await AddAsync(w, w.Plant);
        await using (var db = pg.NewContext())
        {
            await db.Database.ExecuteSqlRawAsync($"UPDATE plant_photos SET trait_id = {trait.Id}, caption = 'x' WHERE photo_id = '{photo.Id}'");
        }

        await w.S.Traits.DeleteAsync("p1", trait.Id, confirm: true);

        Assert.Empty(await QueuedAsync(pg));
        Assert.Equal(1, await pg.NewContext().PlantPhotos.CountAsync());
    }

    // ---- the worker and the sweep on the real tables ----

    [PostgresFact]
    public async Task The_worker_deletes_the_queued_objects_retries_after_a_storage_failure_and_leaves_other_photos_alone()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var gone = await AddAsync(w, w.Plant);
        var stays = await AddAsync(w, w.Other);
        await using (var db = pg.NewContext())
        {
            await db.Database.ExecuteSqlRawAsync($"DELETE FROM plant_photos WHERE photo_id = '{gone.Id}'");
        }
        var clock = new TestClock();
        var cleaner = Cleaner(w, clock: clock);

        w.Storage.FailDeletes = true;
        Assert.Equal(0, await cleaner.DrainOnceAsync());
        Assert.Equal(2, (await QueuedAsync(pg)).Count);
        await using (var db = pg.NewContext())
        {
            Assert.All(await db.StorageDeletions.AsNoTracking().ToListAsync(), d => Assert.Equal(1, d.Attempts));
        }

        w.Storage.FailDeletes = false;
        clock.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(2, await Cleaner(w, clock: clock).DrainOnceAsync());

        Assert.Empty(await QueuedAsync(pg));
        Assert.Equal(new[] { stays.Object, stays.Thumb }.OrderBy(k => k), w.Storage.Objects.Keys.OrderBy(k => k));
    }

    [PostgresFact]
    public async Task The_sweep_finds_orphans_and_missing_objects_in_both_directions_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var old = DateTime.UtcNow.AddDays(-2);
        var fine = await AddAsync(w, w.Plant, createdAt: old);
        var broken = await AddAsync(w, w.Other, createdAt: old);
        w.Storage.Objects.Remove(broken.Thumb);
        w.Storage.Objects["plant-photos/u1/lost/orphan.jpg"] = new FakeFileStorage.StoredObject(new byte[] { 1 }, "image/jpeg");
        foreach (var key in w.Storage.Objects.Keys.ToList()) w.Storage.Modified[key] = old;

        var result = await Cleaner(w).SweepOnceAsync();

        Assert.Equal(1, result.RowsRemoved);
        Assert.Equal(1, result.OrphansQueued);
        Assert.Equal(fine.Id, (await pg.NewContext().PlantPhotos.AsNoTracking().SingleAsync()).PhotoId);
        // The orphan object, plus both keys of the removed row (queued by the trigger; the thumbnail is already gone, which a delete tolerates).
        Assert.Equal(new[] { broken.Object, broken.Thumb, "plant-photos/u1/lost/orphan.jpg" }.OrderBy(k => k), await QueuedAsync(pg));
        await Cleaner(w).DrainOnceAsync();
        Assert.Equal(new[] { fine.Object, fine.Thumb }.OrderBy(k => k), w.Storage.Objects.Keys.OrderBy(k => k));
    }

    // ---- the migration ----

    [PostgresFact]
    public async Task The_migration_creates_the_outbox_and_trigger_and_goes_down_and_up_without_touching_photos()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        var w = await NewAsync(pg);
        var photo = await AddAsync(w, w.Plant);
        await db.Database.ExecuteSqlRawAsync("INSERT INTO storage_deletions (object_key) VALUES ('plant-photos/u1/x/y.jpg')");
        Assert.False(db.Database.HasPendingModelChanges());

        await migrator.MigrateAsync(Before);

        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM information_schema.tables WHERE table_name = 'storage_deletions'"));
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_plant_photos_queue_object_deletion'"));
        Assert.Equal(0L, await Scalar(db, "SELECT count(*) FROM pg_proc WHERE proname = 'plant_photos_queue_object_deletion'"));
        Assert.Equal(1L, await Scalar(db, "SELECT count(*) FROM plant_photos"));
        await db.Database.ExecuteSqlRawAsync($"DELETE FROM plant_photos WHERE photo_id = '{photo.Id}'"); // no trigger, no error

        await migrator.MigrateAsync(Migration);

        Assert.Equal(1L, await Scalar(db, "SELECT count(*) FROM information_schema.tables WHERE table_name = 'storage_deletions'"));
        Assert.Equal(1L, await Scalar(db, "SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_plant_photos_queue_object_deletion'"));
        var definition = (await db.Database.SqlQueryRaw<string>("SELECT pg_get_functiondef('plant_photos_queue_object_deletion'::regproc) AS \"Value\"").ToListAsync()).Single();
        Assert.Contains("public.storage_deletions", definition); // schema-qualified: a search_path cannot redirect it
        var again = await AddAsync(w, w.Plant);
        await db.Database.ExecuteSqlRawAsync($"DELETE FROM plant_photos WHERE photo_id = '{again.Id}'");
        Assert.Equal(2L, await Scalar(db, $"SELECT count(*) FROM storage_deletions WHERE object_key IN ('{again.Object}', '{again.Thumb}')"));
    }

    [PostgresFact]
    public async Task The_outbox_defaults_fill_in_by_themselves()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();

        await db.Database.ExecuteSqlRawAsync("INSERT INTO storage_deletions (object_key) VALUES ('plant-photos/u1/x/y.jpg')");

        var row = await db.StorageDeletions.AsNoTracking().SingleAsync();
        Assert.Equal(0, row.Attempts);
        Assert.InRange(row.CreatedAt, DateTime.UtcNow.AddMinutes(-2), DateTime.UtcNow.AddMinutes(2));
        Assert.InRange(row.NextAttemptAt, DateTime.UtcNow.AddMinutes(-2), DateTime.UtcNow.AddMinutes(2));
    }

    private static async Task<long> Scalar(AppDbContext db, string sql) =>
        (await db.Database.SqlQueryRaw<long>($"SELECT ({sql}) AS \"Value\"").ToListAsync()).Single();

    // ---- photo count and cover: one query per page ----

    [PostgresFact]
    public async Task A_page_of_plants_gets_its_photo_counts_and_covers_in_one_extra_query_whatever_the_page_size()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var plants = new List<PlantDto> { w.Plant, w.Other };
        for (var i = 0; i < 28; i++) plants.Add(await w.S.FounderAsync("p1"));
        var firstOfFirst = await AddAsync(w, plants[0], createdAt: new DateTime(2026, 6, 1, 8, 0, 0, DateTimeKind.Utc));
        await AddAsync(w, plants[0], createdAt: new DateTime(2026, 6, 1, 9, 0, 0, DateTimeKind.Utc));
        foreach (var p in plants.Skip(1).Take(5)) await AddAsync(w, p);

        async Task<(int Commands, int PhotoQueries, PagedResultDto<PlantDto> Page)> Load(int size)
        {
            var counter = new AllCommandCounter();
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
            var lines = new LineService(db, Options.Create(new PedigreeOptions()));
            var page = await new PlantService(db, lines, Options.Create(new PedigreeOptions())).GetPlantsAsync("p1", new PlantListQuery { PageSize = size });
            return (counter.Sql.Count, counter.Sql.Count(q => q.Contains("plant_photos")), page);
        }

        var (few, fewPhotoQueries, fewPage) = await Load(3);
        var (many, manyPhotoQueries, manyPage) = await Load(30);

        Assert.Equal(few, many);
        Assert.Equal(1, fewPhotoQueries);
        Assert.Equal(1, manyPhotoQueries);
        var first = manyPage.Items.Single(p => p.PlantId == plants[0].PlantId);
        Assert.Equal(2, first.PhotoCount);
        Assert.Equal(firstOfFirst.Id, first.CoverPhotoId);
        Assert.Equal(5, manyPage.Items.Count(p => p.PhotoCount == 1));
        Assert.Equal(24, manyPage.Items.Count(p => p.PhotoCount == 0 && p.CoverPhotoId is null));
        Assert.Equal(3, fewPage.Items.Count);
    }

    [PostgresFact]
    public async Task The_batch_of_links_is_one_query_for_one_or_sixty_ids_and_ignores_other_projects_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        await w.S.ProjectAsync("u2", "p2");
        var theirs = await w.S.FounderAsync("p2");
        var foreign = await AddAsync(w, theirs, "p2");
        var mine = new List<Guid>();
        for (var i = 0; i < 4; i++) mine.Add((await AddAsync(w, w.Plant)).Id);

        async Task<(int Commands, PhotoUrlsResponse Answer)> Ask(IEnumerable<Guid> ids)
        {
            var counter = new AllCommandCounter();
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
            var service = new PlantPhotoService(db, w.Storage, null!, Options.Create(new PedigreeOptions()),
                Options.Create(new PhotoOptions()), NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());
            var answer = await service.GetUrlsAsync("p1", new PhotoUrlsRequest { PhotoIds = ids.ToArray(), Size = "thumb" });
            return (counter.Sql.Count, answer);
        }

        var (one, oneAnswer) = await Ask(mine.Take(1));
        var (sixty, sixtyAnswer) = await Ask(mine.Concat(new[] { foreign.Id }).Concat(Enumerable.Range(0, 55).Select(_ => Guid.NewGuid())));

        Assert.Equal(1, one);
        Assert.Equal(1, sixty);
        Assert.Single(oneAnswer.Items);
        Assert.Equal(mine.OrderBy(i => i), sixtyAnswer.Items.Select(i => i.PhotoId).OrderBy(i => i));
    }
}
