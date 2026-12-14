using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/plants/{plantId}/photos")]
public class PlantPhotosController : OwnedResourceControllerBase
{
    // A request body over this is refused by the server itself (413) before it is read.
    // The file is capped at 8 MB (400 file_too_large); the rest is form overhead.
    internal const long MaxBody = 8_650_000;

    private readonly IPlantPhotoService _photos;

    public PlantPhotosController(IPlantPhotoService photos, IProjectsService projectsService) : base(projectsService)
    {
        _photos = photos;
    }

    // At most 5 photos per plant, so the list needs no paging.
    [HttpGet]
    public async Task<IActionResult> GetPhotos(string userId, string projectId, string plantId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var photos = await _photos.ListAsync(projectId, plantId);
        return photos is null ? NotFound() : Ok(photos);
    }

    // One photo with fresh links: how a client renews a link that has expired.
    [HttpGet("{photoId:guid}")]
    public async Task<IActionResult> GetPhoto(string userId, string projectId, string plantId, Guid photoId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var photo = await _photos.GetAsync(projectId, plantId, photoId);
        return photo is null ? NotFound() : Ok(photo);
    }

    // 201 with the photo; 200 with the stored photo when this photo id was already uploaded (a replay).
    [HttpPost]
    [ServiceFilter(typeof(PhotoBodySizeFilter), Order = -1)]
    [ServiceFilter(typeof(PhotoUploadRateLimitFilter))]
    [RequestSizeLimit(MaxBody)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxBody, ValueCountLimit = 8)]
    public async Task<IActionResult> UploadPhoto(string userId, string projectId, string plantId, [FromForm] UploadPlantPhotoRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            // The folder name in storage comes from the verified claim, never from the route string.
            var callerId = User.FindFirstValue(UserTokenValidator.UserIdClaim);
            if (callerId is null) return Forbid();
            var result = await _photos.UploadAsync(projectId, callerId, plantId, request, HttpContext.RequestAborted);
            if (result is null) return NotFound();
            return result.Created ? StatusCode(StatusCodes.Status201Created, result.Photo) : Ok(result.Photo);
        });
    }

    [HttpPut("{photoId:guid}")]
    [ServiceFilter(typeof(PhotoWriteRateLimitFilter))]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> UpdatePhoto(string userId, string projectId, string plantId, Guid photoId, UpdatePlantPhotoRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var updated = await _photos.UpdateAsync(projectId, plantId, photoId, request);
            return updated is null ? NotFound() : Ok(updated);
        });
    }

    [HttpDelete("{photoId:guid}")]
    [ServiceFilter(typeof(PhotoWriteRateLimitFilter))]
    public async Task<IActionResult> DeletePhoto(string userId, string projectId, string plantId, Guid photoId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await _photos.DeleteAsync(projectId, plantId, photoId) ? NoContent() : NotFound();
    }
}
