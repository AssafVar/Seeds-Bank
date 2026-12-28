using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Plant photos against a real Postgres: the migration, the constraints (raw SQL plays a buggy or hostile
// writer that skips the services), the cascades, and several requests uploading at once.
public class PlantPhotosPostgresTests
{
    private const string Before = "20261204200456_AddSowings";
    private const string Migration = "20261213185952_AddPlantPhotos";
    private const string ForeignKey = "23503";
    private const string Check = "23514";
    private const string Unique = "23505";

    private sealed class TinyProcessor : IPlantImageProcessor
    {
        public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default) =>
            Task.FromResult(new ProcessedImage(new byte[] { 0xFF, 0xD8, 0xFF, 1 }, new byte[] { 0xFF, 0xD8, 0xFF, 2 }, 40, 30));
    }

    private sealed class HookProcessor(Action onProcess) : IPlantImageProcessor
    {
        public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default)
        {
            onProcess();
            return Task.FromResult(new ProcessedImage(new byte[] { 0xFF, 0xD8, 0xFF, 1 }, new byte[] { 0xFF, 0xD8, 0xFF, 2 }, 40, 30));
        }
    }

    // The storage outbox worker, run by hand on its own context.
    private static Task<int> DrainAsync(PostgresTestDb pg, FakeFileStorage storage) =>
        new StorageCleaner(pg.NewContext(), storage, Options.Create(new StorageCleanupOptions()), NullLogger<StorageCleaner>.Instance, TimeProvider.System).DrainOnceAsync();

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    // One request: its own context (and connection) and service, sharing the storage.
    private static PlantPhotoService Another(PostgresTestDb pg, FakeFileStorage storage, PedigreeOptions? options = null) =>
        new(pg.NewContext(), storage, new TinyProcessor(), Options.Create(options ?? new PedigreeOptions()),
            Options.Create(new PhotoOptions { UploadsEnabled = true }), NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());

    private static UploadPlantPhotoRequest Upload(Guid? id = null, int? traitId = null) => new()
    {
        File = new FormFile(new MemoryStream(new byte[] { 1, 2, 3 }), 0, 3, "file", "a.jpg"),
        PhotoId = id ?? Guid.NewGuid(),
        TraitId = traitId,
    };

    private sealed record World(PostgresTestDb Pg, TestServices S, FakeFileStorage Storage, PlantDto Plant, PlantDto Other);

    private static async Task<World> NewAsync(PostgresTestDb pg, PedigreeOptions? options = null)
    {
        var s = new TestServices(pg.NewContext(), options);
        await s.ProjectAsync("u1", "p1");
        return new World(pg, s, new FakeFileStorage(), await s.FounderAsync("p1"), await s.FounderAsync("p1"));
    }

    private static async Task<string> CodeOf(AppDbContext db, string sql)
    {
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync(sql));
        return (ex as PostgresException ?? ex.InnerException as PostgresException)!.SqlState;
    }

    private static string Insert(string project, string plant, Guid id, string extra = "", string trait = "NULL", int width = 10, string caption = "NULL", string? objectKey = null) =>
        "INSERT INTO plant_photos (project_id, photo_id, plant_id, trait_id, taken_on, caption, object_key, thumb_key, width, height, bytes) " +
        $"VALUES ('{project}', '{id}', '{plant}', {trait}, '2026-06-01', {caption}, '{objectKey ?? "k/" + id}', 'k/{id}-t', {width}, 10, 100){extra}";

    // ---- the migration ----

    [PostgresFact]
    public async Task The_migration_adds_one_table_with_set_null_on_the_trait_link_and_goes_up_and_down_without_touching_data()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);

        var s = new TestServices(db);
        await LaterMigrationColumns.AddColumnAsync(db);
        await s.ProjectAsync("u1", "p1");
        var plant = await s.FounderAsync("p1");
        await s.AddTraitAsync("p1", "Height", "number");
        db.ChangeTracker.Clear();
        await LaterMigrationColumns.RemoveColumnAsync(db);
        var data = string.Join("|", await Query<string>(db,
            "SELECT i.plant_id || ',' || i.tag || ',' || (SELECT count(*) FROM trait_definitions) AS \"Value\" FROM project_items i"));
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name = 'plant_photos'")).Single());

        await migrator.MigrateAsync(Migration);

        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name = 'plant_photos'")).Single());
        Assert.Equal(data, string.Join("|", await Query<string>(db,
            "SELECT i.plant_id || ',' || i.tag || ',' || (SELECT count(*) FROM trait_definitions) AS \"Value\" FROM project_items i")));
        var constraints = string.Join("\n", await Query<string>(db,
            "SELECT conname || ' ' || pg_get_constraintdef(oid) AS \"Value\" FROM pg_constraint WHERE conrelid = 'plant_photos'::regclass ORDER BY 1"));
        Assert.Contains("PRIMARY KEY (project_id, photo_id)", constraints);
        Assert.Contains("FOREIGN KEY (project_id, trait_id) REFERENCES trait_definitions(project_id, id) ON DELETE SET NULL (trait_id)", constraints);
        Assert.Contains("FOREIGN KEY (project_id, plant_id) REFERENCES project_items(project_id, plant_id) ON DELETE CASCADE", constraints);
        Assert.Contains("FOREIGN KEY (project_id) REFERENCES projects(project_id) ON DELETE CASCADE", constraints);
        Assert.Contains("CK_plant_photos_caption_length", constraints);
        Assert.Contains("CK_plant_photos_size", constraints);
        Assert.False(db.Database.HasPendingModelChanges());

        await migrator.MigrateAsync(Before);
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name = 'plant_photos'")).Single());
        Assert.Equal(data, string.Join("|", await Query<string>(db,
            "SELECT i.plant_id || ',' || i.tag || ',' || (SELECT count(*) FROM trait_definitions) AS \"Value\" FROM project_items i")));

        await migrator.MigrateAsync(Migration);
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name = 'plant_photos'")).Single());
        Assert.NotNull(plant);
    }

    // ---- constraints ----

    [PostgresFact]
    public async Task The_database_refuses_a_photo_for_a_plant_of_another_project_a_second_object_key_and_bad_values()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        await w.S.ProjectAsync("u2", "p2");
        var theirs = await w.S.FounderAsync("p2");
        await using var db = pg.NewContext();

        // The head schema (every migration applied) has the trait link as ON DELETE SET NULL (trait_id).
        var traitKey = (await Query<string>(db,
            "SELECT pg_get_constraintdef(oid) AS \"Value\" FROM pg_constraint WHERE conrelid = 'plant_photos'::regclass AND conname LIKE 'FK_plant_photos_trait%'")).Single();
        Assert.Equal("FOREIGN KEY (project_id, trait_id) REFERENCES trait_definitions(project_id, id) ON DELETE SET NULL (trait_id)", traitKey);

        // The plant belongs to p2, the row says p1.
        Assert.Equal(ForeignKey, await CodeOf(db, Insert("p1", theirs.PlantId, Guid.NewGuid())));
        Assert.Equal(ForeignKey, await CodeOf(db, Insert("no-project", w.Plant.PlantId, Guid.NewGuid())));
        // A trait of the other project.
        var foreign = await w.S.AddTraitAsync("p2", "T", "text");
        Assert.Equal(ForeignKey, await CodeOf(db, Insert("p1", w.Plant.PlantId, Guid.NewGuid(), trait: foreign.Id.ToString())));

        var id = Guid.NewGuid();
        await db.Database.ExecuteSqlRawAsync(Insert("p1", w.Plant.PlantId, id, objectKey: "same/key"));
        Assert.Equal(Unique, await CodeOf(db, Insert("p1", w.Plant.PlantId, Guid.NewGuid(), objectKey: "same/key")));  // object key is unique
        Assert.Equal(Unique, await CodeOf(db, Insert("p1", w.Plant.PlantId, id)));                                    // (project, photo) is the key
        Assert.Equal(Check, await CodeOf(db, Insert("p1", w.Plant.PlantId, Guid.NewGuid(), width: 0)));
        // varchar(200) answers first (22001); the CHECK is a second guard on the same rule.
        Assert.Equal("22001", await CodeOf(db, Insert("p1", w.Plant.PlantId, Guid.NewGuid(), caption: $"'{new string('a', 201)}'")));
        // The same photo id in another project is a different photo.
        await db.Database.ExecuteSqlRawAsync(Insert("p2", theirs.PlantId, id));
    }

    // ---- cascades ----

    [PostgresFact]
    public async Task Deleting_a_plant_deletes_its_photos_and_their_objects_and_a_project_delete_cascades_too()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var service = Another(pg, w.Storage);
        await service.UploadAsync("p1", "u1", w.Plant.PlantId, Upload());
        await service.UploadAsync("p1", "u1", w.Plant.PlantId, Upload());
        var kept = (await service.UploadAsync("p1", "u1", w.Other.PlantId, Upload()))!.Photo;
        Assert.Equal(6, w.Storage.Objects.Count);

        var plants = new PlantService(pg.NewContext(), new LineService(pg.NewContext(), Options.Create(new PedigreeOptions())),
            Options.Create(new PedigreeOptions()));
        Assert.Equal(DeletePlantStatus.Deleted, (await plants.DeleteAsync("p1", w.Plant.PlantId, confirm: false)).Status);

        await using var db = pg.NewContext();
        Assert.Equal(kept.PhotoId, (await db.PlantPhotos.AsNoTracking().SingleAsync()).PhotoId);
        // The objects go through the outbox (queued by the trigger), not inline: the worker deletes them.
        Assert.Equal(6, w.Storage.Objects.Count);
        Assert.Equal(4, await db.StorageDeletions.CountAsync());
        await new StorageCleaner(pg.NewContext(), w.Storage, Options.Create(new StorageCleanupOptions()), NullLogger<StorageCleaner>.Instance, TimeProvider.System).DrainOnceAsync();
        Assert.Equal(2, w.Storage.Objects.Count);

        await db.Database.ExecuteSqlRawAsync("DELETE FROM project_items WHERE project_id = 'p1'");
        Assert.Equal(0, await db.PlantPhotos.CountAsync());
    }

    [PostgresFact]
    public async Task Deleting_a_trait_clears_the_link_and_keeps_the_photo_in_its_project()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var trait = await w.S.AddTraitAsync("p1", "Leaf", "text");
        var service = Another(pg, w.Storage);
        var linked = (await service.UploadAsync("p1", "u1", w.Plant.PlantId, Upload(traitId: trait.Id)))!.Photo;
        Assert.Equal(trait.Id, linked.TraitId);

        var traits = new TraitService(pg.NewContext());
        Assert.Equal(DeleteTraitStatus.Deleted, (await traits.DeleteAsync("p1", trait.Id, confirm: true)).Status);

        await using var db = pg.NewContext();
        var row = await db.PlantPhotos.AsNoTracking().SingleAsync();
        Assert.Null(row.TraitId);
        Assert.Equal("p1", row.ProjectId);
        Assert.Equal(w.Plant.PlantId, row.PlantId);
        Assert.Equal(linked.PhotoId, row.PhotoId);
    }

    [PostgresFact]
    public async Task Undo_of_a_sowing_is_blocked_while_a_seedling_has_a_photo_and_changes_nothing()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var s = new TestServices(pg.NewContext());
        await s.ProjectAsync("u1", "p1");
        var a = await s.FounderAsync("p1");
        var b = await s.FounderAsync("p1");
        var f1 = await s.CrossAsync("p1", a, b, "Roma", count: 2);
        var pop = f1.Plants[0].PopulationId;
        await s.KeepAsync("p1", pop, f1.Plants.ToArray());
        var pollination = (await s.SelfAsync("p1", pop, f1.Plants.Take(1), on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var lot = (await s.Pollinations.AddLotAsync("p1", pollination.Id, new SeedLotRequest { SeedCount = 10 }))!.LotId!.Value;
        var sowing = await s.Sowings.SowAsync("p1", TestServices.SowRequest((lot, 3)));
        var seedling = await s.Db.ProjectItems.AsNoTracking().FirstAsync(i => i.SowingItemId != null);
        var storage = new FakeFileStorage();
        await Another(pg, storage).UploadAsync("p1", "u1", seedling.PlantId, Upload());

        var ex = await Assert.ThrowsAsync<PedigreeException>(() => new TestServices(pg.NewContext()).Sowings.UndoAsync("p1", sowing.Id));

        Assert.Equal(PedigreeCodes.UndoBlocked, ex.Code);
        Assert.Contains("1 seedling already has photos.", ex.Message);
        await using var db = pg.NewContext();
        Assert.Equal(1, await db.PlantPhotos.CountAsync());
        Assert.Equal(3, await db.ProjectItems.CountAsync(i => i.SowingItemId != null));
    }

    // ---- several requests at once ----

    [PostgresFact]
    public async Task Eight_parallel_uploads_for_one_plant_make_exactly_five_photos_and_clean_up_the_rest()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(async () =>
        {
            try { return (await Another(pg, w.Storage).UploadAsync("p1", "u1", w.Plant.PlantId, Upload()))!.Created ? "created" : "replay"; }
            catch (PedigreeException ex) { return ex.Code; }
        })));

        Assert.Equal(5, outcomes.Count(o => o == "created"));
        Assert.Equal(3, outcomes.Count(o => o == PedigreeCodes.PhotoLimit));
        await using var db = pg.NewContext();
        Assert.Equal(5, await db.PlantPhotos.CountAsync());
        await DrainAsync(pg, w.Storage);
        // Five photos, two objects each; the three losers left nothing behind.
        Assert.Equal(10, w.Storage.Objects.Count);
        Assert.Equal((await db.PlantPhotos.AsNoTracking().ToListAsync()).SelectMany(p => new[] { p.ObjectKey, p.ThumbKey }).OrderBy(k => k),
            w.Storage.Objects.Keys.OrderBy(k => k));
    }

    [PostgresFact]
    public async Task Parallel_uploads_of_the_same_photo_id_make_one_row_and_the_others_are_replays()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var id = Guid.NewGuid();

        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(() =>
            Another(pg, w.Storage).UploadAsync("p1", "u1", w.Plant.PlantId, Upload(id)))));

        Assert.Equal(1, results.Count(r => r!.Created));
        Assert.All(results, r => Assert.Equal(id, r!.Photo.PhotoId));
        await using var db = pg.NewContext();
        await DrainAsync(pg, w.Storage);
        Assert.Equal(1, await db.PlantPhotos.CountAsync());
        Assert.Equal(2, w.Storage.Objects.Count);
    }

    [PostgresFact]
    public async Task Parallel_uploads_of_the_same_photo_id_for_two_plants_make_one_photo_and_a_409_for_the_other()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var id = Guid.NewGuid();

        var outcomes = await Task.WhenAll(new[] { w.Plant, w.Other, w.Plant, w.Other }.Select(plant => Task.Run(async () =>
        {
            try { return (await Another(pg, w.Storage).UploadAsync("p1", "u1", plant.PlantId, Upload(id)))!.Photo.PlantId; }
            catch (PedigreeException ex) { return ex.Code; }
        })));

        await using var db = pg.NewContext();
        var winner = (await db.PlantPhotos.AsNoTracking().SingleAsync()).PlantId;
        Assert.Equal(2, outcomes.Count(o => o == winner));
        await DrainAsync(pg, w.Storage);
        Assert.Equal(2, outcomes.Count(o => o == PedigreeCodes.PhotoIdConflict));
        Assert.Equal(2, w.Storage.Objects.Count);
    }

    [PostgresFact]
    public async Task The_project_cap_holds_under_parallel_uploads_to_different_plants()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var options = new PedigreeOptions { MaxPhotosPerProject = 3 };
        var w = await NewAsync(pg, options);

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 8).Select(i => Task.Run(async () =>
        {
            try { return (await Another(pg, w.Storage, options).UploadAsync("p1", "u1", (i % 2 == 0 ? w.Plant : w.Other).PlantId, Upload()))!.Created ? "created" : "replay"; }
            catch (PedigreeException ex) { return ex.Code; }
        })));

        Assert.Equal(3, outcomes.Count(o => o == "created"));
        Assert.Equal(5, outcomes.Count(o => o == PedigreeCodes.QuotaExceeded));
        await using var db = pg.NewContext();
        await DrainAsync(pg, w.Storage);
        Assert.Equal(3, await db.PlantPhotos.CountAsync());
        Assert.Equal(6, w.Storage.Objects.Count);
    }

    [PostgresFact]
    public async Task The_account_cap_holds_under_parallel_uploads_to_two_projects_of_one_user()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var options = new PedigreeOptions { MaxPhotosPerAccount = 3 };
        var w = await NewAsync(pg, options);
        await w.S.ProjectAsync("u1", "p1b");
        var second = await w.S.FounderAsync("p1b");
        await w.S.ProjectAsync("u2", "p2");
        var stranger = await w.S.FounderAsync("p2");

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 10).Select(i => Task.Run(async () =>
        {
            var (project, plant) = i % 2 == 0 ? ("p1", w.Plant.PlantId) : ("p1b", second.PlantId);
            try { return (await Another(pg, w.Storage, options).UploadAsync(project, "u1", plant, Upload()))!.Created ? "created" : "replay"; }
            catch (PedigreeException ex) { return ex.Code; }
        })));

        Assert.Equal(3, outcomes.Count(o => o == "created"));
        Assert.Equal(7, outcomes.Count(o => o == PedigreeCodes.AccountPhotoLimit));
        await using var db = pg.NewContext();
        await DrainAsync(pg, w.Storage);
        Assert.Equal(3, await db.PlantPhotos.CountAsync());
        Assert.Equal(6, w.Storage.Objects.Count);
        // Another account is not held back by u1's total.
        Assert.True((await Another(pg, w.Storage, options).UploadAsync("p2", "u2", stranger.PlantId, Upload()))!.Created);
    }

    [PostgresFact]
    public async Task A_plant_deleted_during_the_decode_is_a_clean_null_and_leaves_no_object_or_row()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await NewAsync(pg);
        var service = new PlantPhotoService(pg.NewContext(), w.Storage,
            new HookProcessor(() => pg.NewContext().Database.ExecuteSqlRaw($"DELETE FROM project_items WHERE plant_id = '{w.Plant.PlantId}'")),
            Options.Create(new PedigreeOptions()), Options.Create(new PhotoOptions { UploadsEnabled = true }),
            NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());

        var result = await service.UploadAsync("p1", "u1", w.Plant.PlantId, Upload());

        Assert.Null(result);
        await using var db = pg.NewContext();
        await DrainAsync(pg, w.Storage);
        Assert.Equal(0, await db.PlantPhotos.CountAsync());
        Assert.Empty(w.Storage.Objects);
    }
}
