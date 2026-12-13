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

    private readonly AppDbContext _db;
    private readonly IFileStorage _storage;
    private readonly IPlantImageProcessor _images;
    private readonly PedigreeOptions _quotas;
    private readonly PhotoOptions _photoOptions;
    private readonly ILogger<PlantPhotoService> _logger;

    public PlantPhotoService(
        AppDbContext db, IFileStorage storage, IPlantImageProcessor images,
        IOptions<PedigreeOptions> quotas, IOptions<PhotoOptions> photoOptions, ILogger<PlantPhotoService> logger)
    {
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
        return rows.Select(ToDto).ToList();
    }

    // ---- upload ----

    public async Task<UploadPhotoResult?> UploadAsync(
        string projectId, string userId, string plantId, UploadPlantPhotoRequest request, CancellationToken ct = default)
    {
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

        // 2. The plant and the trait, in this project only.
        if (await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is null) return null;
        if (request.TraitId is { } traitId) await RequireLinkableTraitAsync(projectId, traitId);

        // 3. Replay, before any cap: a retry never fails on a limit it already used.
        var existing = await FindAsync(projectId, request.PhotoId);
        if (existing is not null) return Replay(existing, plantId);

        // 4. Cheap early caps, so a full plant costs no CPU. Re-checked under the lock below.
        await EnsureRoomAsync(projectId, userId, plantId);

        // 5. The pipeline and the two objects. Nothing of the upload is kept but the pixels.
        ProcessedImage image;
        await using (var stream = file.OpenReadStream())
        {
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

            // 6. One transaction under the project lock: replay and caps again, then the row.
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
                if (again is not null) return (Photo: again, Created: false);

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
                return (Photo: row, Created: true);
            });

            if (!result.Created)
            {
                // Another request with the same photo id won: ours is not needed.
                await TryDeleteAsync(objectKey, thumbKey);
                return Replay(result.Photo, plantId);
            }
            return new UploadPhotoResult(ToDto(result.Photo), true);
        }
        catch
        {
            // A cap lost a race, the database failed, the client went away: nothing may stay in storage.
            await TryDeleteAsync(objectKey, thumbKey); // deleting a missing object is harmless
            throw;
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
        return ToDto(photo);
    }

    // ---- delete ----

    public async Task<bool> DeleteAsync(string projectId, string plantId, Guid photoId)
    {
        var photo = await _db.PlantPhotos.FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PlantId == plantId && p.PhotoId == photoId);
        if (photo is null) return false;

        var keys = new[] { photo.ObjectKey, photo.ThumbKey };
        _db.PlantPhotos.Remove(photo);
        await _db.SaveChangesAsync();
        // The row is the truth: it is gone. The objects follow, best effort. (Cleanup that survives a failure
        // here is the storage outbox of server PR 2.)
        await TryDeleteAsync(keys);
        return true;
    }

    // ---- helpers ----

    private Task<PlantPhoto?> FindAsync(string projectId, Guid photoId) =>
        _db.PlantPhotos.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == projectId && p.PhotoId == photoId);

    // Same photo id: on the same plant it is a replay (the stored photo, the new bytes ignored);
    // on another plant of the project it is a clash.
    private static UploadPhotoResult Replay(PlantPhoto existing, string plantId)
    {
        if (existing.PlantId != plantId)
        {
            throw PedigreeException.Conflict("photoId", PedigreeCodes.PhotoIdConflict,
                "That photo id was already used for a different plant.");
        }
        return new UploadPhotoResult(ToDto(existing), false);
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

    private Task TryDeleteAsync(params string[] keys) => PhotoStorage.TryDeleteAsync(_storage, _logger, keys);

    // Folder names in storage are the server's own ids; anything outside [A-Za-z0-9_-] is hashed so a
    // key can never carry a slash or a dot-dot.
    internal static string KeySegment(string id) =>
        id.Length > 0 && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_')
            ? id
            : Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id))).ToLowerInvariant();

    internal static PlantPhotoDto ToDto(PlantPhoto p) => new()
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

// Best-effort removal of stored objects, for callers that must not hold a logger themselves
// (PlantService). Logs only the exception type: keys, ids and file names never.
public interface IPhotoObjectCleaner
{
    Task DeleteAsync(IReadOnlyCollection<string> keys);
}

public sealed class PhotoObjectCleaner : IPhotoObjectCleaner
{
    private readonly IFileStorage _storage;
    private readonly ILogger<PhotoObjectCleaner> _logger;

    public PhotoObjectCleaner(IFileStorage storage, ILogger<PhotoObjectCleaner> logger)
    {
        _storage = storage;
        _logger = logger;
    }

    public Task DeleteAsync(IReadOnlyCollection<string> keys) => PhotoStorage.TryDeleteAsync(_storage, _logger, keys.ToArray());
}

// Best-effort removal of stored objects. Logs only the exception type: keys, ids and file names never.
internal static class PhotoStorage
{
    public static async Task TryDeleteAsync(IFileStorage storage, ILogger logger, params string[] keys)
    {
        foreach (var key in keys)
        {
            try
            {
                await storage.DeleteAsync(key);
            }
            catch (Exception ex)
            {
                logger.LogWarning("A plant photo object could not be deleted ({ExceptionType}).", ex.GetType().Name);
            }
        }
    }
}
