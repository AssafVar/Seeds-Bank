using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services.Photos;

public sealed record UploadPhotoResult(PlantPhotoDto Photo, bool Created);

public interface IPlantPhotoService
{
    /// <summary>The plant's photos, oldest first (at most 5); null when the plant is not in the project.</summary>
    Task<List<PlantPhotoDto>?> ListAsync(string projectId, string plantId);

    /// <summary>
    /// Stores a photo. Created = false is a replay (same photo id, same plant): the stored photo is returned and the
    /// new bytes are ignored. Null when the plant is not in the project. userId only names the storage folder; the
    /// caller has already proved it owns the project.
    /// </summary>
    Task<UploadPhotoResult?> UploadAsync(string projectId, string userId, string plantId, UploadPlantPhotoRequest request, CancellationToken ct = default);

    Task<PlantPhotoDto?> UpdateAsync(string projectId, string plantId, Guid photoId, UpdatePlantPhotoRequest request);

    Task<bool> DeleteAsync(string projectId, string plantId, Guid photoId);
}
