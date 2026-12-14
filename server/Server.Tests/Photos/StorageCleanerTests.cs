using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Photos;

// The storage outbox and the orphan sweep on the in-memory database (the trigger that fills the outbox in
// PostgreSQL is covered in PlantPhotosPostgresTests). Time is moved with TestClock, never waited for.
public class StorageCleanerTests
{
    private const string User = "u1";
    private const string Project = "p1";

    private sealed class RecordingLogger : ILogger<StorageCleaner>
    {
        public List<string> Lines { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add(formatter(state, exception));
    }

    private sealed class TinyProcessor : IPlantImageProcessor
    {
        public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default) =>
            Task.FromResult(new ProcessedImage(new byte[] { 0xFF, 0xD8, 0xFF, 1 }, new byte[] { 0xFF, 0xD8, 0xFF, 2 }, 40, 30));
    }

    private sealed class World
    {
        public required TestServices S { get; init; }
        public required PlantPhotoService Service { get; init; }
        public required StorageCleaner Cleaner { get; init; }
        public required RecordingLogger Log { get; init; }
        public required PlantDto Plant { get; init; }
        public AppDbContext Db => S.Db;
        public FakeFileStorage Storage => S.Storage;
    }

    private static async Task<World> NewAsync(StorageCleanupOptions? options = null)
    {
        var s = TestServices.Create();
        await s.ProjectAsync(User, Project);
        var log = new RecordingLogger();
        return new World
        {
            S = s,
            Service = new PlantPhotoService(s.Db, s.Storage, new TinyProcessor(), Options.Create(s.Options),
                Options.Create(new PhotoOptions()), NullLogger<PlantPhotoService>.Instance, new UserDecodeGate()),
            Cleaner = new StorageCleaner(s.Db, s.Storage, Options.Create(options ?? new StorageCleanupOptions()), log, s.Clock),
            Log = log,
            Plant = await s.FounderAsync(Project),
        };
    }

    private static UploadPlantPhotoRequest Upload(Guid? id = null) => new()
    {
        File = new FormFile(new MemoryStream(new byte[] { 1, 2, 3 }), 0, 3, "file", "a.jpg"),
        PhotoId = id ?? Guid.NewGuid(),
    };

    private static async Task<PlantPhoto> AddPhotoAsync(World w)
    {
        var dto = (await w.Service.UploadAsync(Project, User, w.Plant.PlantId, Upload()))!.Photo;
        return await w.Db.PlantPhotos.AsNoTracking().SingleAsync(p => p.PhotoId == dto.PhotoId);
    }

    private static Task<List<string>> Queued(World w) =>
        w.Db.StorageDeletions.AsNoTracking().OrderBy(d => d.Id).Select(d => d.ObjectKey).ToListAsync();

    private static void Put(World w, string key, byte b = 1) =>
        w.Storage.Objects[key] = new FakeFileStorage.StoredObject(new[] { b }, "image/jpeg");

    // ---- the outbox: what puts objects in it ----

    [Fact]
    public async Task Deleting_a_photo_queues_both_objects_and_the_worker_deletes_them_and_the_entries()
    {
        var w = await NewAsync();
        var photo = await AddPhotoAsync(w);

        await w.Service.DeleteAsync(Project, w.Plant.PlantId, photo.PhotoId);

        Assert.Equal(new[] { photo.ObjectKey, photo.ThumbKey }, await Queued(w));
        Assert.Equal(2, w.Storage.Objects.Count); // not inline: the worker does it
        Assert.Equal(2, await w.Cleaner.DrainOnceAsync());
        Assert.Empty(w.Storage.Objects);
        Assert.Empty(await Queued(w));
        Assert.Equal(0, await w.Cleaner.DrainOnceAsync());
    }

    [Fact]
    public async Task Deleting_a_plant_queues_its_photos_objects_and_only_those()
    {
        var w = await NewAsync();
        var other = await w.S.FounderAsync(Project);
        var mine = await AddPhotoAsync(w);
        var kept = (await w.Service.UploadAsync(Project, User, other.PlantId, Upload()))!.Photo;
        var keptRow = await w.Db.PlantPhotos.AsNoTracking().SingleAsync(p => p.PhotoId == kept.PhotoId);

        await w.S.Plants.DeleteAsync(Project, w.Plant.PlantId, confirm: false);

        Assert.Equal(new[] { mine.ObjectKey, mine.ThumbKey }.OrderBy(k => k), (await Queued(w)).OrderBy(k => k));
        await w.Cleaner.DrainOnceAsync();
        Assert.Equal(new[] { keptRow.ObjectKey, keptRow.ThumbKey }.OrderBy(k => k), w.Storage.Objects.Keys.OrderBy(k => k));
    }

    [Fact]
    public async Task A_storage_outage_at_delete_time_loses_nothing_the_entries_wait_and_succeed_on_a_later_try()
    {
        var w = await NewAsync();
        var photo = await AddPhotoAsync(w);
        await w.Service.DeleteAsync(Project, w.Plant.PlantId, photo.PhotoId);
        w.Storage.FailDeletes = true;

        Assert.Equal(0, await w.Cleaner.DrainOnceAsync());
        var entries = await w.Db.StorageDeletions.AsNoTracking().ToListAsync();
        Assert.All(entries, e => Assert.Equal(1, e.Attempts));
        Assert.Equal(2, w.Storage.Objects.Count);

        // Backing off: an immediate retry does not touch them.
        w.Storage.FailDeletes = false;
        Assert.Equal(0, await w.Cleaner.DrainOnceAsync());
        Assert.Equal(2, w.Storage.Objects.Count);

        // Later the storage is back and the same entries are finished.
        w.S.Clock.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(2, await w.Cleaner.DrainOnceAsync());
        Assert.Empty(w.Storage.Objects);
        Assert.Empty(await Queued(w));
    }

    [Fact]
    public async Task The_backoff_grows_and_after_the_last_attempt_the_entry_is_left_alone_and_logged_once_without_the_key()
    {
        var w = await NewAsync(new StorageCleanupOptions { MaxAttempts = 3 });
        var photo = await AddPhotoAsync(w);
        await w.Service.DeleteAsync(Project, w.Plant.PlantId, photo.PhotoId);
        w.Storage.FailDeletes = true;

        for (var i = 0; i < 6; i++)
        {
            await w.Cleaner.DrainOnceAsync();
            w.S.Clock.Advance(TimeSpan.FromHours(2));
        }

        var entries = await w.Db.StorageDeletions.AsNoTracking().ToListAsync();
        Assert.Equal(2, entries.Count);
        Assert.All(entries, e => Assert.Equal(3, e.Attempts)); // stopped at the limit
        var errors = w.Log.Lines.Where(l => l.Contains("could not be deleted")).ToList();
        Assert.Equal(2, errors.Count); // once per entry
        Assert.All(w.Log.Lines, l => Assert.DoesNotContain("plant-photos", l));
        Assert.All(w.Log.Lines, l => Assert.DoesNotContain("storage is down", l));
        // Once ops fix the storage and reset the entry, it is deleted.
        w.Storage.FailDeletes = false;
        foreach (var e in await w.Db.StorageDeletions.ToListAsync()) e.Attempts = 0;
        await w.Db.SaveChangesAsync();
        Assert.Equal(2, await w.Cleaner.DrainOnceAsync());
    }

    [Fact]
    public async Task A_lost_upload_race_queues_the_new_objects_instead_of_deleting_them_inline()
    {
        var w = await NewAsync();
        var plantId = w.Plant.PlantId;
        // The plant is deleted while the picture is being processed: the objects are orphans.
        var service = new PlantPhotoService(w.Db, w.Storage, new HookProcessor(() =>
            {
                var plant = w.Db.ProjectItems.Single(i => i.PlantId == plantId);
                w.Db.ProjectItems.Remove(plant);
                w.Db.SaveChanges();
            }),
            Options.Create(w.S.Options), Options.Create(new PhotoOptions()), NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());

        Assert.Null(await service.UploadAsync(Project, User, plantId, Upload()));

        Assert.Equal(2, w.Storage.Objects.Count);
        var queued = await Queued(w);
        Assert.Equal(2, queued.Count);
        Assert.Equal(queued.OrderBy(k => k), w.Storage.Objects.Keys.OrderBy(k => k));
        await w.Cleaner.DrainOnceAsync();
        Assert.Empty(w.Storage.Objects);
    }

    private sealed class HookProcessor(Action onProcess) : IPlantImageProcessor
    {
        public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default)
        {
            onProcess();
            return Task.FromResult(new ProcessedImage(new byte[] { 0xFF, 0xD8, 0xFF, 1 }, new byte[] { 0xFF, 0xD8, 0xFF, 2 }, 40, 30));
        }
    }

    [Fact]
    public async Task A_failed_save_queues_both_objects_for_the_worker_and_still_throws_the_original_error()
    {
        var w = await NewAsync();
        w.Storage.FailUploadWhen = key => key.EndsWith("-t.jpg"); // display image up, thumbnail refused

        await Assert.ThrowsAsync<IOException>(() => w.Service.UploadAsync(Project, User, w.Plant.PlantId, Upload()));

        Assert.Empty(await w.Db.PlantPhotos.ToListAsync());
        Assert.Equal(2, (await Queued(w)).Count);
        await w.Cleaner.DrainOnceAsync();
        Assert.Empty(w.Storage.Objects);
    }

    [Fact]
    public async Task An_object_that_a_committed_row_points_to_is_never_deleted_whatever_the_outbox_says()
    {
        var w = await NewAsync();
        var photo = await AddPhotoAsync(w);
        w.Db.StorageDeletions.Add(new StorageDeletion { ObjectKey = photo.ObjectKey });
        await w.Db.SaveChangesAsync();

        await w.Cleaner.DrainOnceAsync();

        Assert.Contains(photo.ObjectKey, w.Storage.Objects.Keys);
        Assert.Empty(w.Storage.DeletedKeys);
        Assert.Empty(await Queued(w)); // the stale entry is dropped
    }

    [Fact]
    public async Task One_drain_handles_at_most_one_batch()
    {
        var w = await NewAsync(new StorageCleanupOptions { BatchSize = 3 });
        for (var i = 0; i < 5; i++) { Put(w, $"plant-photos/x/{i}.jpg"); w.Db.StorageDeletions.Add(new StorageDeletion { ObjectKey = $"plant-photos/x/{i}.jpg" }); }
        await w.Db.SaveChangesAsync();

        Assert.Equal(3, await w.Cleaner.DrainOnceAsync());
        Assert.Equal(2, await w.Cleaner.DrainOnceAsync());
        Assert.Empty(w.Storage.Objects);
    }

    // ---- the sweep: objects without rows ----

    [Fact]
    public async Task The_sweep_queues_an_old_object_that_no_row_points_to_and_ignores_young_ones_and_referenced_ones()
    {
        var w = await NewAsync();
        var photo = await AddPhotoAsync(w);                       // referenced
        Put(w, "plant-photos/u1/p/orphan-old.jpg");
        Put(w, "plant-photos/u1/p/orphan-young.jpg");
        w.Storage.Modified["plant-photos/u1/p/orphan-old.jpg"] = DateTime.UtcNow.AddHours(-3);
        w.Storage.Modified["plant-photos/u1/p/orphan-young.jpg"] = DateTime.UtcNow.AddMinutes(-20);
        Put(w, "gallery/not-ours.jpg");                           // another prefix: never listed
        w.Storage.Modified["gallery/not-ours.jpg"] = DateTime.UtcNow.AddDays(-9);
        w.Storage.Modified[photo.ObjectKey] = DateTime.UtcNow.AddDays(-2);
        w.Storage.Modified[photo.ThumbKey] = DateTime.UtcNow.AddDays(-2);
        w.S.Clock.Advance(TimeSpan.Zero);

        var result = await w.Cleaner.SweepOnceAsync();

        Assert.Equal(1, result.OrphansQueued);
        Assert.Equal(new[] { "plant-photos/u1/p/orphan-old.jpg" }, await Queued(w));
        // A second sweep does not queue it twice.
        Assert.Equal(0, (await w.Cleaner.SweepOnceAsync()).OrphansQueued);
        Assert.Single(await Queued(w));
        await w.Cleaner.DrainOnceAsync();
        Assert.DoesNotContain("plant-photos/u1/p/orphan-old.jpg", w.Storage.Objects.Keys);
        Assert.Contains("plant-photos/u1/p/orphan-young.jpg", w.Storage.Objects.Keys);
        Assert.Contains("gallery/not-ours.jpg", w.Storage.Objects.Keys);
        Assert.Contains(photo.ObjectKey, w.Storage.Objects.Keys);
        Assert.Contains(photo.ThumbKey, w.Storage.Objects.Keys);
    }

    [Fact]
    public async Task A_young_object_becomes_an_orphan_once_it_is_over_an_hour_old()
    {
        var w = await NewAsync();
        Put(w, "plant-photos/u1/p/late.jpg");

        Assert.Equal(0, (await w.Cleaner.SweepOnceAsync()).OrphansQueued);
        w.S.Clock.Advance(TimeSpan.FromMinutes(61));
        Assert.Equal(1, (await w.Cleaner.SweepOnceAsync()).OrphansQueued);
    }

    [Fact]
    public async Task The_sweep_checks_objects_in_batches_across_the_whole_listing()
    {
        var w = await NewAsync();
        for (var i = 0; i < 1_200; i++)
        {
            var key = $"plant-photos/u1/p/{i:D5}.jpg";
            Put(w, key);
            w.Storage.Modified[key] = DateTime.UtcNow.AddDays(-1);
        }

        Assert.Equal(1_200, (await w.Cleaner.SweepOnceAsync()).OrphansQueued);
        Assert.Equal(1_200, await w.Db.StorageDeletions.CountAsync());
    }

    // ---- the sweep: rows without objects ----

    [Fact]
    public async Task The_sweep_removes_an_old_row_whose_object_is_missing_and_queues_its_other_object()
    {
        var w = await NewAsync();
        var broken = await AddPhotoAsync(w);
        var fine = await AddPhotoAsync(w);
        w.Storage.Objects.Remove(broken.ThumbKey);                // the thumbnail vanished
        w.S.Clock.Advance(TimeSpan.FromHours(2));

        var result = await w.Cleaner.SweepOnceAsync();

        Assert.Equal(1, result.RowsRemoved);
        var left = await w.Db.PlantPhotos.AsNoTracking().SingleAsync();
        Assert.Equal(fine.PhotoId, left.PhotoId);
        Assert.Contains(broken.ObjectKey, await Queued(w));       // the object that is still there follows
        await w.Cleaner.DrainOnceAsync();
        Assert.DoesNotContain(broken.ObjectKey, w.Storage.Objects.Keys);
        Assert.Contains(fine.ObjectKey, w.Storage.Objects.Keys);
        // The plant list no longer counts it.
        Assert.Equal(1, (await w.S.Plants.GetPlantAsync(Project, w.Plant.PlantId))!.PhotoCount);
    }

    [Fact]
    public async Task A_young_row_whose_object_is_not_there_yet_is_left_alone()
    {
        var w = await NewAsync();
        var photo = await AddPhotoAsync(w);
        w.Storage.Objects.Remove(photo.ObjectKey);

        var result = await w.Cleaner.SweepOnceAsync();

        Assert.Equal(0, result.RowsRemoved);
        Assert.Single(await w.Db.PlantPhotos.ToListAsync());
    }

    [Fact]
    public async Task A_sweep_that_finds_too_many_missing_objects_removes_no_row_and_logs_an_error()
    {
        var w = await NewAsync(new StorageCleanupOptions { MaxRowsRemovedPerSweep = 2 });
        for (var i = 0; i < 3; i++) await AddPhotoAsync(w);
        w.Storage.Objects.Clear(); // a wrong bucket or a storage outage
        w.S.Clock.Advance(TimeSpan.FromHours(2));

        var result = await w.Cleaner.SweepOnceAsync();

        Assert.Equal(0, result.RowsRemoved);
        Assert.Equal(3, await w.Db.PlantPhotos.CountAsync());
        Assert.Contains(w.Log.Lines, l => l.Contains("removed none"));
    }

    [Fact]
    public async Task A_listing_that_fails_changes_nothing()
    {
        var w = await NewAsync();
        await AddPhotoAsync(w);
        w.S.Clock.Advance(TimeSpan.FromHours(2));
        w.Storage.FailList = true;

        var result = await w.Cleaner.SweepOnceAsync();

        Assert.True(result.RowCheckSkipped);
        Assert.Equal(0, result.RowsRemoved);
        Assert.Single(await w.Db.PlantPhotos.ToListAsync());
        Assert.Empty(await Queued(w));
        Assert.All(w.Log.Lines, l => Assert.DoesNotContain("storage is down", l));
    }

    [Fact]
    public async Task A_listing_too_big_to_hold_still_collects_orphans_but_skips_the_row_check()
    {
        var w = await NewAsync(new StorageCleanupOptions { MaxReconcileKeys = 1_000 });
        var photo = await AddPhotoAsync(w);
        w.Storage.Objects.Remove(photo.ObjectKey);
        for (var i = 0; i < 1_100; i++)
        {
            var key = $"plant-photos/u1/p/{i:D5}.jpg";
            Put(w, key);
            w.Storage.Modified[key] = DateTime.UtcNow.AddDays(-1);
        }
        w.S.Clock.Advance(TimeSpan.FromHours(2));

        var result = await w.Cleaner.SweepOnceAsync();

        Assert.True(result.RowCheckSkipped);
        Assert.True(result.OrphansQueued >= 1_100);
        Assert.Single(await w.Db.PlantPhotos.ToListAsync()); // the row stays: no proof it is broken
    }
}
