using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Controllers;

// Photo calls that span plants of one project.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/photos")]
public class ProjectPhotosController : OwnedResourceControllerBase
{
    private readonly IPlantPhotoService _photos;

    public ProjectPhotosController(IPlantPhotoService photos, IProjectsService projectsService) : base(projectsService)
    {
        _photos = photos;
    }

    // Signed links (60 seconds) for up to 60 photos, for the thumbnails on screen. An id that is not in this
    // project is left out of the answer: a foreign id looks exactly like one that does not exist.
    [HttpPost("urls")]
    [ServiceFilter(typeof(OfflineRateLimitFilter))]
    [RequestSizeLimit(16_384)]
    public async Task<IActionResult> GetUrls(string userId, string projectId, PhotoUrlsRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _photos.GetUrlsAsync(projectId, request)));
    }
}
