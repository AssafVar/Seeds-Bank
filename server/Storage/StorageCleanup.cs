using System.ComponentModel.DataAnnotations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Storage;

// Section "StorageCleanup". Validated at startup, like the rate limits.
public class StorageCleanupOptions
{
    public const string SectionName = "StorageCleanup";

    // Switch the background work off (ops, or a host with no storage). Deletes then wait in the outbox.
    public bool Enabled { get; set; } = true;

    [Range(1, 3_600)]
    public int DrainIntervalSeconds { get; set; } = 30;

    [Range(1, 10_080)]
    public int SweepIntervalMinutes { get; set; } = 60;

    // Entries handled per drain.
    [Range(1, 1_000)]
    public int BatchSize { get; set; } = 100;

    // Failed deletes per entry before it is left alone (logged once).
    [Range(1, 100)]
    public int MaxAttempts { get; set; } = 10;

    // The sweep only touches objects and rows at least this old, so an upload in flight is never taken for an orphan.
    [Range(60, 10_080)]
    public int OrphanMinAgeMinutes { get; set; } = 60;

    // The sweep keeps the listed keys in memory to find rows whose object is missing. Past this many it
    // still collects orphan objects but skips the row check (and says so in the log).
    [Range(1_000, 5_000_000)]
    public int MaxReconcileKeys { get; set; } = 500_000;

    // A sweep that finds more missing objects than this deletes no row at all and logs an error: a wrong
    // bucket, a wrong prefix or a storage outage must never wipe a whole library.
    [Range(1, 10_000)]
    public int MaxRowsRemovedPerSweep { get; set; } = 100;
}

// Where the outbox is filled from the application. In PostgreSQL a trigger on plant_photos queues the keys of
// every deleted row (cascades included), so nothing here runs for a row delete; the in-memory test provider
// has no triggers and must queue by hand.
public static class StorageOutbox
{
    public const string PhotoPrefix = "plant-photos/";

    // Adds the keys to the outbox; the caller saves.
    public static void Enqueue(AppDbContext db, IEnumerable<string> keys, DateTime now)
    {
        foreach (var key in keys.Distinct(StringComparer.Ordinal))
        {
            db.StorageDeletions.Add(new StorageDeletion { ObjectKey = key, CreatedAt = now, NextAttemptAt = now });
        }
    }

    // For code that deletes photo rows: queue by hand only where there is no trigger.
    public static void EnqueueWhereNoTrigger(AppDbContext db, IEnumerable<string> keys, DateTime now)
    {
        if (!db.Database.IsRelational()) Enqueue(db, keys, now);
    }
}

// The outbox worker and the orphan sweep. One instance per scope; DrainOnceAsync and SweepOnceAsync are what
// the background service calls (and what the tests call). Logs fixed text, counts and exception types only:
// never a key, an id, a file name or an exception message.
public class StorageCleaner
{
    private readonly AppDbContext _db;
    private readonly IFileStorage _storage;
    private readonly StorageCleanupOptions _options;
    private readonly ILogger<StorageCleaner> _logger;
    private readonly TimeProvider _clock;

    public StorageCleaner(AppDbContext db, IFileStorage storage, IOptions<StorageCleanupOptions> options,
        ILogger<StorageCleaner> logger, TimeProvider clock)
    {
        _db = db;
        _storage = storage;
        _options = options.Value;
        _logger = logger;
        _clock = clock;
    }

    private DateTime Now => _clock.GetUtcNow().UtcDateTime;

    // ---- the outbox ----

    /// <summary>Deletes the objects of up to one batch of due entries. Returns how many entries were finished.</summary>
    public async Task<int> DrainOnceAsync(CancellationToken ct = default)
    {
        var now = Now;
        _db.ChangeTracker.Clear();
        var batch = await _db.StorageDeletions
            // A fresh entry (the database trigger stamps it with the database's clock, which may differ from this host's)
            // is always due; only a failed one waits for its backoff, which this host set from its own clock.
            .Where(d => d.Attempts < _options.MaxAttempts && (d.Attempts == 0 || d.NextAttemptAt <= now))
            .OrderBy(d => d.Id)
            .Take(_options.BatchSize)
            .ToListAsync(ct);
        if (batch.Count == 0) return 0;

        // An object that a committed row points to is never deleted, whatever the outbox says.
        var keys = batch.Select(d => d.ObjectKey).Distinct().ToList();
        var pointedAt = (await _db.PlantPhotos.AsNoTracking()
                .Where(p => keys.Contains(p.ObjectKey) || keys.Contains(p.ThumbKey))
                .Select(p => new { p.ObjectKey, p.ThumbKey }).ToListAsync(ct))
            .SelectMany(p => new[] { p.ObjectKey, p.ThumbKey })
            .ToHashSet(StringComparer.Ordinal);

        var finished = 0;
        foreach (var entry in batch)
        {
            if (!pointedAt.Contains(entry.ObjectKey))
            {
                try
                {
                    await _storage.DeleteAsync(entry.ObjectKey, ct);
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    entry.Attempts++;
                    entry.NextAttemptAt = now + Backoff(entry.Attempts);
                    if (entry.Attempts >= _options.MaxAttempts)
                    {
                        _logger.LogError("A stored object could not be deleted after {Attempts} attempts and is left in the outbox ({ExceptionType}).",
                            entry.Attempts, ex.GetType().Name);
                    }
                    continue;
                }
            }
            _db.StorageDeletions.Remove(entry);
            finished++;
        }

        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            // Another instance finished some of these entries first. Deleting an object twice is harmless.
            // Report 0 so the service's "keep draining while batches are full" loop stops instead of spinning.
            _db.ChangeTracker.Clear();
            return 0;
        }
        return finished;
    }

    // 30 s, 1 min, 2 min ... at most an hour.
    private static TimeSpan Backoff(int attempts) =>
        TimeSpan.FromSeconds(Math.Min(3_600, 30 * Math.Pow(2, Math.Min(attempts - 1, 10))));

    // ---- the sweep ----

    public sealed record SweepResult(int OrphansQueued, int RowsRemoved, bool RowCheckSkipped, int Rearmed = 0);

    /// <summary>
    /// Both directions, for objects and rows older than OrphanMinAgeMinutes: objects under plant-photos/ that no
    /// row points to (and that are not queued already) go to the outbox; rows whose object is missing are removed
    /// (their other object follows through the outbox).
    /// </summary>
    public async Task<SweepResult> SweepOnceAsync(CancellationToken ct = default)
    {
        var cutoff = Now - TimeSpan.FromMinutes(_options.OrphanMinAgeMinutes);
        var rearmed = await RearmDeadEntriesAsync(ct);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var overflow = false;
        var candidates = new List<string>(500);
        var queued = 0;

        try
        {
            await foreach (var o in _storage.ListAsync(StorageOutbox.PhotoPrefix, ct))
            {
                if (!overflow)
                {
                    if (seen.Count < _options.MaxReconcileKeys) seen.Add(o.Key);
                    else { overflow = true; seen.Clear(); }
                }
                if (o.LastModified > cutoff) continue;
                candidates.Add(o.Key);
                if (candidates.Count >= 500)
                {
                    queued += await QueueUnreferencedAsync(candidates, ct);
                    candidates.Clear();
                }
            }
            queued += await QueueUnreferencedAsync(candidates, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            // An incomplete listing proves nothing about missing objects, so no row is touched.
            _logger.LogWarning("The storage sweep could not list the bucket ({ExceptionType}).", ex.GetType().Name);
            return new SweepResult(queued, 0, true, rearmed);
        }

        if (overflow)
        {
            _logger.LogWarning("The storage sweep skipped the missing-object check: more than {Limit} objects.", _options.MaxReconcileKeys);
            return new SweepResult(queued, 0, true, rearmed);
        }

        var removed = await RemoveRowsWithMissingObjectsAsync(seen, cutoff, ct);
        if (queued > 0 || removed > 0)
        {
            _logger.LogInformation("The storage sweep queued {Orphans} orphan object(s) and removed {Rows} photo row(s) with a missing object.", queued, removed);
        }
        return new SweepResult(queued, removed, false, rearmed);
    }

    // An entry that ran out of attempts (the storage was down for hours) is tried again by every sweep, so a deleted
    // photo's object cannot stay in storage for ever because of one long outage.
    private async Task<int> RearmDeadEntriesAsync(CancellationToken ct)
    {
        _db.ChangeTracker.Clear();
        var dead = await _db.StorageDeletions.Where(d => d.Attempts >= _options.MaxAttempts).ToListAsync(ct);
        if (dead.Count == 0) return 0;
        var now = Now;
        foreach (var entry in dead)
        {
            entry.Attempts = 0;
            entry.NextAttemptAt = now;
        }
        await _db.SaveChangesAsync(ct);
        _db.ChangeTracker.Clear();
        _logger.LogInformation("The storage sweep re-armed {Count} cleanup entries that had run out of attempts.", dead.Count);
        return dead.Count;
    }

    private async Task<int> QueueUnreferencedAsync(List<string> keys, CancellationToken ct)
    {
        if (keys.Count == 0) return 0;
        _db.ChangeTracker.Clear();
        var referenced = (await _db.PlantPhotos.AsNoTracking()
                .Where(p => keys.Contains(p.ObjectKey) || keys.Contains(p.ThumbKey))
                .Select(p => new { p.ObjectKey, p.ThumbKey }).ToListAsync(ct))
            .SelectMany(p => new[] { p.ObjectKey, p.ThumbKey })
            .ToHashSet(StringComparer.Ordinal);
        var alreadyQueued = (await _db.StorageDeletions.AsNoTracking()
                .Where(d => keys.Contains(d.ObjectKey)).Select(d => d.ObjectKey).ToListAsync(ct))
            .ToHashSet(StringComparer.Ordinal);

        var orphans = keys.Where(k => !referenced.Contains(k) && !alreadyQueued.Contains(k)).ToList();
        if (orphans.Count == 0) return 0;
        StorageOutbox.Enqueue(_db, orphans, Now);
        await _db.SaveChangesAsync(ct);
        _db.ChangeTracker.Clear();
        return orphans.Count;
    }

    private async Task<int> RemoveRowsWithMissingObjectsAsync(HashSet<string> present, DateTime cutoff, CancellationToken ct)
    {
        _db.ChangeTracker.Clear();
        var oldRows = 0;
        var suspects = new List<(string ProjectId, Guid PhotoId, string ObjectKey, string ThumbKey)>();
        await foreach (var row in _db.PlantPhotos.AsNoTracking()
            .Where(p => p.CreatedAt <= cutoff)
            .Select(p => new { p.ProjectId, p.PhotoId, p.ObjectKey, p.ThumbKey })
            .AsAsyncEnumerable().WithCancellation(ct))
        {
            oldRows++;
            if (!present.Contains(row.ObjectKey) || !present.Contains(row.ThumbKey)) suspects.Add((row.ProjectId, row.PhotoId, row.ObjectKey, row.ThumbKey));
        }
        if (suspects.Count == 0) return 0;

        // Guard 1: an empty listing next to old rows is a wrong bucket or an outage, never "everything is gone".
        if (present.Count == 0)
        {
            _logger.LogError("The storage sweep listed no objects at all but {Rows} photo rows exist; it removed none.", oldRows);
            return 0;
        }
        // Guard 2: many suspects means the listing (or the bucket) is wrong, not the rows. At 3 or more, or 20% of
        // the old rows, whichever is more, nothing is touched. Guard 3: the absolute cap.
        var ratioLimit = Math.Max(3, (int)Math.Ceiling(oldRows * 0.2));
        if (suspects.Count >= ratioLimit || suspects.Count > _options.MaxRowsRemovedPerSweep)
        {
            _logger.LogError("The storage sweep found {Count} of {Rows} photo rows with a missing object, past its limit; it removed none.",
                suspects.Count, oldRows);
            return 0;
        }

        // Guard 4: the listing is only a hint. A row goes only when a direct check says one of its objects is gone.
        var broken = new List<(string ProjectId, Guid PhotoId)>();
        foreach (var s in suspects)
        {
            try
            {
                if (!await _storage.ExistsAsync(s.ObjectKey, ct) || !await _storage.ExistsAsync(s.ThumbKey, ct)) broken.Add((s.ProjectId, s.PhotoId));
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning("The storage sweep could not confirm an object is missing ({ExceptionType}); the row stays.", ex.GetType().Name);
            }
        }

        var removed = 0;
        foreach (var (projectId, photoId) in broken)
        {
            // Read the row again: it may have been deleted since, and the objects are read from the row, never from the listing.
            var row = await _db.PlantPhotos.FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PhotoId == photoId, ct);
            if (row is null) continue;
            _db.PlantPhotos.Remove(row);
            StorageOutbox.EnqueueWhereNoTrigger(_db, new[] { row.ObjectKey, row.ThumbKey }, Now);
            await _db.SaveChangesAsync(ct);
            removed++;
        }
        _db.ChangeTracker.Clear();
        return removed;
    }
}

// Runs the drain every DrainIntervalSeconds and the sweep every SweepIntervalMinutes (the first one a couple
// of minutes after start). A failure is logged by type and never stops the loop.
public class StorageCleanupService : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly StorageCleanupOptions _options;
    private readonly ILogger<StorageCleanupService> _logger;
    private readonly TimeProvider _clock;

    public StorageCleanupService(IServiceScopeFactory scopes, IOptions<StorageCleanupOptions> options,
        ILogger<StorageCleanupService> logger, TimeProvider clock)
    {
        _scopes = scopes;
        _options = options.Value;
        _logger = logger;
        _clock = clock;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!_options.Enabled) return;
        var nextSweep = _clock.GetUtcNow() + TimeSpan.FromMinutes(2);
        try
        {
            using var timer = new PeriodicTimer(TimeSpan.FromSeconds(_options.DrainIntervalSeconds));
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                var sweep = _clock.GetUtcNow() >= nextSweep;
                if (sweep) nextSweep = _clock.GetUtcNow() + TimeSpan.FromMinutes(_options.SweepIntervalMinutes);
                await RunOnceAsync(sweep, stoppingToken);
            }
        }
        catch (OperationCanceledException)
        {
            // Shutting down.
        }
    }

    internal async Task RunOnceAsync(bool sweep, CancellationToken ct)
    {
        try
        {
            using var scope = _scopes.CreateScope();
            var cleaner = scope.ServiceProvider.GetRequiredService<StorageCleaner>();
            // Keep draining while full batches come back, so a big cascade is not left waiting.
            while (await cleaner.DrainOnceAsync(ct) >= _options.BatchSize) { }
            if (sweep) await cleaner.SweepOnceAsync(ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning("Storage cleanup failed ({ExceptionType}).", ex.GetType().Name);
        }
    }
}

public static class StorageCleanupExtensions
{
    public static IServiceCollection AddStorageCleanup(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddOptions<StorageCleanupOptions>()
            .Bind(configuration.GetSection(StorageCleanupOptions.SectionName))
            .ValidateDataAnnotations()
            .ValidateOnStart();
        services.TryAddSingleton(TimeProvider.System);
        services.AddScoped<StorageCleaner>();
        services.AddHostedService<StorageCleanupService>();
        return services;
    }
}
