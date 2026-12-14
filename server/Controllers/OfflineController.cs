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
//        A rejected item is final for that item (until its cause is fixed); the rest of the batch is saved.
//        A wrongly typed field, a bad date or text, or an id that was used for another value refuses that item
//        alone. A created item has clamped = true when its recordedAt was moved into the allowed window.
//   400  the envelope is malformed: no items, more than 100, a missing, empty or repeated clientId, or a body
//        that is not valid JSON for the request. Nothing was applied. A 400 means "split the batch and send the
//        items one by one to find the bad one"; the client does that and moves the culprit to "Needs attention".
//   401, 403, 404 (project), 413: nothing was applied.
//   429 and every 5xx (including 503 with Retry-After): nothing was applied. A database failure rolls the whole
//        batch back (the same-day counts are read inside the same transaction), so these mean "try again
//        later", never "this score was refused". Send the same items again; the client ids make that safe.
//        The one exception is a 5xx that comes after the commit (the answer is lost on the way): the retry then
//        returns every item as replayed.
// All answers carry Cache-Control: no-store (ApiNoStoreMiddleware covers every /api route).
//
// Notes for the client:
//  - Always send observedOn as the phone's local calendar date. When it is left out the server uses the UTC
//    day of the recorded time, which can be the wrong day for a breeder far from UTC.
//  - A retry of an item whose observation was deleted online in the meantime creates it again. This is accepted
//    behaviour: the client drops a queued item only after it has seen a result.
//  - A retry of an item that was saved is answered as replayed even if the trait was archived or its limits
//    changed since; only a plant that no longer exists, or an id reused for another plant, trait or value,
//    refuses it.
//  - A reverse proxy in front of the app needs its own request-body size limit and timeout; the 128 KB cap here
//    is Kestrel's.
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
