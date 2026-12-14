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

    /// <summary>One photo with fresh links (to renew an expired one); null when the plant or photo is not in the project.</summary>
    Task<PlantPhotoDto?> GetAsync(string projectId, string plantId, Guid photoId);

    /// <summary>
    /// Links for up to 60 photos of the project, one query. An id that is unknown or belongs to another project is
    /// left out of the answer, so a foreign id looks exactly like one that does not exist.
    /// </summary>
    Task<PhotoUrlsResponse> GetUrlsAsync(string projectId, PhotoUrlsRequest request);

    Task<PlantPhotoDto?> UpdateAsync(string projectId, string plantId, Guid photoId, UpdatePlantPhotoRequest request);

    Task<bool> DeleteAsync(string projectId, string plantId, Guid photoId);
}
