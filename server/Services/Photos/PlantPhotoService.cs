using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Seeds;
using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Services.Photos;

public class PlantPhotoService : IPlantPhotoService
{
    private const int WriteAttempts = 3;

    // A link works for this long and no longer. Fixed, not configurable: it is a security control.
    internal static readonly TimeSpan UrlLifetime = TimeSpan.FromSeconds(60);
    internal const int MaxUrlBatch = 60;
    private const string ImageContentType = "image/jpeg";

    private readonly AppDbContext _db;
    private readonly IFileStorage _storage;
    private readonly IPlantImageProcessor _images;
    private readonly PedigreeOptions _quotas;
    private readonly PhotoOptions _photoOptions;
    private readonly ILogger<PlantPhotoService> _logger;
    private readonly UserDecodeGate _decodes;

    public PlantPhotoService(
        AppDbContext db, IFileStorage storage, IPlantImageProcessor images,
        IOptions<PedigreeOptions> quotas, IOptions<PhotoOptions> photoOptions, ILogger<PlantPhotoService> logger,
        UserDecodeGate decodes)
    {
        _decodes = decodes;
        _db = db;
        _storage = storage;
        _images = images;
        _quotas = quotas.Value;
        _photoOptions = photoOptions.Value;
        _logger = logger;
    }

    // ---- list ----

    public async Task<List<PlantPhotoDto>?> ListAsync(string projectId, string plantId)
    {
        if (await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is null) return null;
        // Bounded by the per-plant cap, so no paging.
        var rows = await _db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId && p.PlantId == plantId)
            .OrderBy(p => p.CreatedAt).ThenBy(p => p.PhotoId)
            .ToListAsync();
        var dtos = new List<PlantPhotoDto>(rows.Count);
        foreach (var row in rows) dtos.Add(await ToDtoAsync(row));
        return dtos;
    }

    // ---- one photo, and links for many ----

    public async Task<PlantPhotoDto?> GetAsync(string projectId, string plantId, Guid photoId)
    {
        var row = await _db.PlantPhotos.AsNoTracking()
            .FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PlantId == plantId && p.PhotoId == photoId);
        return row is null ? null : await ToDtoAsync(row);
    }

    public async Task<PhotoUrlsResponse> GetUrlsAsync(string projectId, PhotoUrlsRequest request)
    {
        var thumb = request.Size switch
        {
            "thumb" => true,
            "display" => false,
            _ => throw new PedigreeException("size", PedigreeCodes.InvalidInput, "Size must be thumb or display."),
        };
        var ids = (request.PhotoIds ?? []).Distinct().ToList();
        if (ids.Count is 0 or > MaxUrlBatch)
            throw new PedigreeException("photoIds", PedigreeCodes.InvalidInput, $"Ask for 1 to {MaxUrlBatch} photos at a time.");

        // One query, always with the project id: another project's photo is simply not in the result.
        var rows = await _db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId && ids.Contains(p.PhotoId))
            .Select(p => new { p.PhotoId, p.ObjectKey, p.ThumbKey })
            .ToListAsync();

        var expires = DateTime.UtcNow + UrlLifetime;
        var response = new PhotoUrlsResponse();
        foreach (var row in rows)
        {
            var url = await _storage.GetReadUrlAsync(thumb ? row.ThumbKey : row.ObjectKey, UrlLifetime, ImageContentType);
            response.Items.Add(new PhotoUrlDto { PhotoId = row.PhotoId, Url = url, ExpiresAt = expires });
        }
        return response;
    }

    // ---- upload ----

    public async Task<UploadPhotoResult?> UploadAsync(
        string projectId, string userId, string plantId, UploadPlantPhotoRequest request, CancellationToken ct = default)
    {
        // 0. The release gate: no upload until it is switched on.
        if (!_photoOptions.UploadsEnabled)
        {
            throw new PedigreeException(null, PedigreeCodes.UploadsDisabled, "Photo upload is not available yet.", 503) { RetryAfterSeconds = 60 };
        }

        // 1. The shape of the request, before anything is looked up.
        if (request.PhotoId == Guid.Empty)
            throw new PedigreeException("photoId", PedigreeCodes.InvalidInput, "Send an id for this photo.");
        var file = request.File;
        if (file is null || file.Length == 0)
            throw new PedigreeException("file", PedigreeCodes.InvalidImage, "Use a JPEG, PNG or WebP picture.");
        if (file.Length > _photoOptions.MaxFileBytes)
            throw new PedigreeException("file", PedigreeCodes.FileTooLarge, "That picture is too big. Use one under 8 MB.");
        var caption = SeedRules.Text(request.Caption, 200, "caption", "A caption");
        var takenOn = SeedRules.Date(request.TakenOn, "takenOn");

        // 2. The plant, in this project only.
        if (await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is null) return null;

        // 3. Replay, before the trait and before any cap: a retry never fails on a trait or a limit it already used.
        var existing = await FindAsync(projectId, request.PhotoId);
        if (existing is not null) return await ReplayAsync(existing, plantId);

        // 4. A new photo: its trait, then the cheap early caps, so a full plant costs no CPU. Both are re-checked under the lock below.
        if (request.TraitId is { } traitId) await RequireLinkableTraitAsync(projectId, traitId);
        await EnsureRoomAsync(projectId, userId, plantId);

        // 5. The pipeline, one decode at a time per user. Nothing of the upload is kept but the pixels.
        ProcessedImage image;
        using (var slot = _decodes.TryEnter(userId, _photoOptions.MaxDecodesPerUser))
        {
            if (slot is null)
            {
                throw new PedigreeException("file", PedigreeCodes.UploadInProgress,
                    "Another picture of yours is still being processed. Try again in a moment.", 429) { RetryAfterSeconds = 3 };
            }
            await using var stream = file.OpenReadStream();
            image = await _images.ProcessAsync(stream, ct);
        }

        var objectId = Guid.NewGuid().ToString("N");
        var prefix = $"plant-photos/{KeySegment(userId)}/{KeySegment(plantId)}/{objectId}";
        var objectKey = prefix + ".jpg";
        var thumbKey = prefix + "-t.jpg";
        try
        {
            await UploadObjectAsync(objectKey, image.Display, ct);
            await UploadObjectAsync(thumbKey, image.Thumb, ct);

            // 6. One transaction under the project lock: plant, replay and caps again, then the row.
            var result = await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
            {
                await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync(ct) : null;
                var now = DateTime.UtcNow;
                await SeedQueries.LockProjectAsync(_db, projectId, now);
                // The account cap spans projects, so it has its own lock (always taken after the project's).
                if (_db.Database.IsRelational())
                {
                    await _db.Database.ExecuteSqlInterpolatedAsync(
                        $"SELECT pg_advisory_xact_lock(hashtextextended({"plant-photos:" + userId}, 0))", ct);
                }

                var again = await FindAsync(projectId, request.PhotoId);
                if (again is not null) return (Photo: again, Created: false, PlantGone: false);

                // The plant may have been deleted while the picture was being processed.
                if (await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is null) return (Photo: (PlantPhoto?)null, Created: false, PlantGone: true);
                if (request.TraitId is { } linked) await RequireLinkableTraitAsync(projectId, linked);
                await EnsureRoomAsync(projectId, userId, plantId);

                var row = new PlantPhoto
                {
                    ProjectId = projectId,
                    PhotoId = request.PhotoId,
                    PlantId = plantId,
                    TraitId = request.TraitId,
                    TakenOn = takenOn,
                    Caption = caption,
                    ObjectKey = objectKey,
                    ThumbKey = thumbKey,
                    Width = image.Width,
                    Height = image.Height,
                    Bytes = image.Display.Length,
                    CreatedAt = now,
                };
                _db.PlantPhotos.Add(row);
                await _db.SaveChangesAsync(ct);
                if (transaction is not null) await transaction.CommitAsync(ct);
                return (Photo: (PlantPhoto?)row, Created: true, PlantGone: false);
            });

            if (AfterCommit is not null) await AfterCommit();

            if (result.PlantGone)
            {
                await QueueDeletionAsync(objectKey, thumbKey);
                return null;
            }
            if (!result.Created)
            {
                // Another request with the same photo id won. Ours is not in any row, so its objects go;
                // the winner's objects are never touched.
                if (result.Photo!.ObjectKey != objectKey) await QueueDeletionAsync(objectKey, thumbKey);
                return await ReplayAsync(result.Photo, plantId);
            }
            return new UploadPhotoResult(await ToDtoAsync(result.Photo!), true);
        }
        catch
        {
            // A cap lost a race, the database failed, the client went away: nothing may stay in storage,
            // but NEVER an object a committed row points to (a failure after the commit). When the check
            // itself fails, keeping an orphan is safer than breaking a photo.
            if (!await RowPointsAtAsync(objectKey)) await QueueDeletionAsync(objectKey, thumbKey);
            throw;
        }
    }

    // Tests only: runs after the row is committed, to play a fault that comes too late for a rollback.
    internal Func<Task>? AfterCommit { get; set; }

    private async Task<bool> RowPointsAtAsync(string objectKey)
    {
        try
        {
            _db.ChangeTracker.Clear();
            return await _db.PlantPhotos.AsNoTracking().AnyAsync(p => p.ObjectKey == objectKey || p.ThumbKey == objectKey);
        }
        catch
        {
            return true;
        }
    }

    // ---- edit ----

    public async Task<PlantPhotoDto?> UpdateAsync(string projectId, string plantId, Guid photoId, UpdatePlantPhotoRequest request)
    {
        if (request.TakenOn is null) throw new PedigreeException("takenOn", PedigreeCodes.InvalidInput, "Say which day the photo was taken.");
        var caption = SeedRules.Text(request.Caption, 200, "caption", "A caption");
        var takenOn = SeedRules.Date(request.TakenOn, "takenOn");

        var photo = await _db.PlantPhotos.FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PlantId == plantId && p.PhotoId == photoId);
        if (photo is null) return null;

        // A trait that is already linked may stay linked even when archived; a new link must be a live trait.
        if (request.TraitId is { } traitId && traitId != photo.TraitId) await RequireLinkableTraitAsync(projectId, traitId);

        photo.TakenOn = takenOn;
        photo.Caption = caption;
        photo.TraitId = request.TraitId;
        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            await _db.SaveChangesAsync();
            return true;
        });
        return await ToDtoAsync(photo);
    }

    // ---- delete ----

    public async Task<bool> DeleteAsync(string projectId, string plantId, Guid photoId)
    {
        var photo = await _db.PlantPhotos.FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PlantId == plantId && p.PhotoId == photoId);
        if (photo is null) return false;

        // The row is the truth. Its two objects are queued in the same save (the database trigger does it in
        // PostgreSQL; the in-memory test provider has none) and StorageCleaner deletes them, retrying on failure.
        _db.PlantPhotos.Remove(photo);
        StorageOutbox.EnqueueWhereNoTrigger(_db, new[] { photo.ObjectKey, photo.ThumbKey }, DateTime.UtcNow);
        await _db.SaveChangesAsync();
        return true;
    }

    // ---- helpers ----

    private Task<PlantPhoto?> FindAsync(string projectId, Guid photoId) =>
        _db.PlantPhotos.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PhotoId == photoId);

    // Same photo id: on the same plant it is a replay (the stored photo, the new bytes ignored);
    // on another plant of the project it is a clash.
    private async Task<UploadPhotoResult> ReplayAsync(PlantPhoto existing, string plantId)
    {
        if (existing.PlantId != plantId)
        {
            throw PedigreeException.Conflict("photoId", PedigreeCodes.PhotoIdConflict,
                "That photo id was already used for a different plant.");
        }
        return new UploadPhotoResult(await ToDtoAsync(existing), false);
    }

    private async Task RequireLinkableTraitAsync(string projectId, int traitId)
    {
        var trait = await _db.TraitDefinitions.AsNoTracking()
            .Where(t => t.ProjectId == projectId && t.Id == traitId)
            .Select(t => new { t.IsArchived }).FirstOrDefaultAsync();
        if (trait is null)
        {
            throw new PedigreeException("traitId", PedigreeCodes.TraitNotFound, "There is no such trait in this project.", 404);
        }
        if (trait.IsArchived)
        {
            throw PedigreeException.Conflict("traitId", PedigreeCodes.TraitArchived, "This trait is archived. Restore it to link photos to it.");
        }
    }

    // Per plant, per project, per account (all the caller's projects). Counts only; nothing is loaded.
    private async Task EnsureRoomAsync(string projectId, string userId, string plantId)
    {
        var onPlant = await _db.PlantPhotos.CountAsync(p => p.ProjectId == projectId && p.PlantId == plantId);
        if (onPlant >= _quotas.MaxPhotosPerPlant)
        {
            throw new PedigreeException("file", PedigreeCodes.PhotoLimit,
                $"A plant can have up to {_quotas.MaxPhotosPerPlant} photos. Delete one to add another.");
        }

        var inProject = await _db.PlantPhotos.CountAsync(p => p.ProjectId == projectId);
        if (inProject >= _quotas.MaxPhotosPerProject)
            throw SeedRules.Quota($"This project is at its limit of {_quotas.MaxPhotosPerProject} photos.");

        var inAccount = await _db.PlantPhotos.CountAsync(p => _db.Projects.Any(pr => pr.ProjectId == p.ProjectId && pr.UserId == userId));
        if (inAccount >= _quotas.MaxPhotosPerAccount)
        {
            throw new PedigreeException("file", PedigreeCodes.AccountPhotoLimit,
                $"Your account is at its limit of {_quotas.MaxPhotosPerAccount} photos.");
        }
    }

    private async Task UploadObjectAsync(string key, byte[] bytes, CancellationToken ct)
    {
        await using var stream = new MemoryStream(bytes, writable: false);
        await _storage.UploadAsync(key, stream, "image/jpeg", ct);
    }

    // Objects that no row points to (a lost race, a failed save): queue them for StorageCleaner. A failure here
    // must not hide the real result, and an orphan that is not queued is found by the sweep (after an hour).
    private async Task QueueDeletionAsync(params string[] keys)
    {
        try
        {
            _db.ChangeTracker.Clear();
            StorageOutbox.Enqueue(_db, keys, DateTime.UtcNow);
            await _db.SaveChangesAsync();
        }
        catch (Exception ex)
        {
            _db.ChangeTracker.Clear();
            _logger.LogWarning("Plant photo objects could not be queued for deletion ({ExceptionType}).", ex.GetType().Name);
        }
    }

    // Folder names in storage are the server's own ids; anything outside [A-Za-z0-9_-] is hashed so a
    // key can never carry a slash or a dot-dot.
    internal static string KeySegment(string id) =>
        id.Length is > 0 and <= 64 && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')
            ? id
            : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id))).ToLowerInvariant();

    // The answer for one photo, with two fresh signed links (display and thumbnail) that last 60 seconds.
    // Only called for a row the caller has already been shown to own. The links are never stored or logged.
    private async Task<PlantPhotoDto> ToDtoAsync(PlantPhoto p)
    {
        var dto = ToDto(p);
        dto.Url = await _storage.GetReadUrlAsync(p.ObjectKey, UrlLifetime, ImageContentType);
        dto.ThumbUrl = await _storage.GetReadUrlAsync(p.ThumbKey, UrlLifetime, ImageContentType);
        dto.UrlExpiresAt = DateTime.UtcNow + UrlLifetime;
        return dto;
    }

    private static PlantPhotoDto ToDto(PlantPhoto p) => new()
    {
        PhotoId = p.PhotoId,
        PlantId = p.PlantId,
        TakenOn = p.TakenOn,
        Caption = p.Caption,
        TraitId = p.TraitId,
        Width = p.Width,
        Height = p.Height,
        Bytes = p.Bytes,
        CreatedAt = p.CreatedAt,
    };
}
