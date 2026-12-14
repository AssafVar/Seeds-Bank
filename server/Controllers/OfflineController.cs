using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// Working in the field without a connection: sending the queued scores, and the read-only bundle to prepare.
//
// The answer contract of the sync (the client relies on it):
//   200  the batch was processed; every item has its own result (created, replayed or rejected with a code).
//        A rejected item is final for that item; the rest of the batch is saved.
//   400  the envelope is malformed (no items, over 100, a missing or repeated clientId): nothing was applied.
//   401, 403, 404 (project), 413: nothing was applied.
//   429 and every 5xx (including 503 with Retry-After): nothing was applied. This means "try again later",
//        never "this score was refused". Send the same items again; the client ids make that safe.
// All answers carry Cache-Control: no-store (ApiNoStoreMiddleware covers every /api route).
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/offline")]
public class OfflineController : OwnedResourceControllerBase
{
    private readonly IObservationService _observations;
    private readonly IOfflineBundleService _bundles;

    public OfflineController(IObservationService observations, IOfflineBundleService bundles, IProjectsService projectsService)
        : base(projectsService)
    {
        _observations = observations;
        _bundles = bundles;
    }

    // 100 scores, 128 KB at most.
    [HttpPost("observations/sync")]
    [ServiceFilter(typeof(OfflineRateLimitFilter))]
    [RequestSizeLimit(131_072)]
    public async Task<IActionResult> Sync(string userId, string projectId, SyncObservationsRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _observations.SyncAsync(projectId, request)));
    }

    // Plants (500 a page) and live traits of one population, with the newest values.
    [HttpGet("populations/{populationId:int}/bundle")]
    [ServiceFilter(typeof(OfflineRateLimitFilter))]
    public async Task<IActionResult> GetBundle(string userId, string projectId, int populationId, [FromQuery] int page = 1, [FromQuery] int pageSize = 500)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var bundle = await _bundles.GetBundleAsync(projectId, populationId, page, pageSize);
        return bundle is null ? NotFound() : Ok(bundle);
    }
}
