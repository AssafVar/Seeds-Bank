using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// Sowing seed lots into seedlings, and undoing a sowing. Every action starts
// with the ownership gate; every id (route and body) is then looked up with
// the project, so a foreign id answers like one that does not exist. Sow,
// preview and undo spend the heavy rate-limit budget.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/sowings")]
public class SowingsController : OwnedResourceControllerBase
{
    private readonly ISowingService _sowings;

    public SowingsController(ISowingService sowings, IProjectsService projectsService) : base(projectsService)
    {
        _sowings = sowings;
    }

    [HttpPost("preview")]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(SeedHeavyRateLimitFilter))]
    public async Task<IActionResult> Preview(string userId, string projectId, SowingPlanRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _sowings.PreviewAsync(projectId, request)));
    }

    // 201 with the sowing, or 200 with replayed = true for a retry of the same request.
    [HttpPost]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(SeedHeavyRateLimitFilter))]
    public async Task<IActionResult> Sow(string userId, string projectId, SowingRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var sowing = await _sowings.SowAsync(projectId, request);
            return sowing.Replayed ? Ok(sowing) : StatusCode(StatusCodes.Status201Created, sowing);
        });
    }

    [HttpGet("{id:long}")]
    public async Task<IActionResult> GetSowing(string userId, string projectId, long id)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var sowing = await _sowings.GetAsync(projectId, id);
            return sowing is null ? NotFound() : Ok(sowing);
        });
    }

    // Undo: 204, 404 when it is not there (or already undone), 409 undo_blocked with a reason.
    [HttpDelete("{id:long}")]
    [ServiceFilter(typeof(SeedHeavyRateLimitFilter))]
    public async Task<IActionResult> Undo(string userId, string projectId, long id)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => await _sowings.UndoAsync(projectId, id) ? NoContent() : NotFound());
    }
}
