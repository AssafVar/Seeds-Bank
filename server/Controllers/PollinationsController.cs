using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// Pollinations ("Mark selfed") and the lots added to them. Every action starts
// with the ownership gate; every id (route and body) is then looked up with
// the project, so a foreign id answers like one that does not exist.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/pollinations")]
public class PollinationsController : OwnedResourceControllerBase
{
    private readonly IPollinationService _pollinations;

    public PollinationsController(IPollinationService pollinations, IProjectsService projectsService) : base(projectsService)
    {
        _pollinations = pollinations;
    }

    // 201 with the new pollinations, or 200 with replayed = true for a retry of the same request.
    [HttpPost("self-batch")]
    [RequestSizeLimit(524288)]
    [ServiceFilter(typeof(SeedHeavyRateLimitFilter))]
    public async Task<IActionResult> SelfBatch(string userId, string projectId, SelfBatchRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var result = await _pollinations.SelfBatchAsync(projectId, request);
            return result.Replayed ? Ok(result) : StatusCode(StatusCodes.Status201Created, result);
        });
    }

    // 201 with the new crosses, or 200 with replayed = true for a retry of the same request.
    [HttpPost("cross-batch")]
    [RequestSizeLimit(524288)]
    [ServiceFilter(typeof(SeedHeavyRateLimitFilter))]
    public async Task<IActionResult> CrossBatch(string userId, string projectId, CrossBatchRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var result = await _pollinations.CrossBatchAsync(projectId, request);
            return result.Replayed ? Ok(result) : StatusCode(StatusCodes.Status201Created, result);
        });
    }

    // Read only: where each cross's seedlings would go.
    [HttpPost("cross-preview")]
    [RequestSizeLimit(524288)]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> CrossPreview(string userId, string projectId, CrossPreviewRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _pollinations.CrossPreviewAsync(projectId, request)));
    }

    [HttpGet("father-candidates")]
    public async Task<IActionResult> GetFatherCandidates(string userId, string projectId, [FromQuery] FatherCandidateQuery query)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _pollinations.GetFatherCandidatesAsync(projectId, query)));
    }

    // Undo of a Mark selfed request: all or nothing, refused once any lot exists.
    [HttpDelete("batches/{batchId:guid}")]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> UndoBatch(string userId, string projectId, Guid batchId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
            await _pollinations.UndoBatchAsync(projectId, batchId) ? NoContent() : NotFound());
    }

    [HttpGet]
    public async Task<IActionResult> GetPollinations(string userId, string projectId, [FromQuery] PollinationQuery query)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _pollinations.GetPageAsync(projectId, query)));
    }

    [HttpGet("{id:long}")]
    public async Task<IActionResult> GetPollination(string userId, string projectId, long id)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var pollination = await _pollinations.GetAsync(projectId, id);
            return pollination is null ? NotFound() : Ok(pollination);
        });
    }

    [HttpPut("{id:long}")]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> UpdatePollination(string userId, string projectId, long id, PollinationUpdateRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var pollination = await _pollinations.UpdateAsync(projectId, id, request);
            return pollination is null ? NotFound() : Ok(pollination);
        });
    }

    // With lots: confirm=true and expectedLotCount (the number the caller saw) are both needed.
    [HttpDelete("{id:long}")]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> DeletePollination(
        string userId, string projectId, long id, [FromQuery] bool confirm = false, [FromQuery] int? expectedLotCount = null)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
            await _pollinations.DeleteAsync(projectId, id, confirm, expectedLotCount) == SeedDeleteStatus.Deleted ? NoContent() : NotFound());
    }

    [HttpPost("{id:long}/lots")]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> AddLot(string userId, string projectId, long id, SeedLotRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var lot = await _pollinations.AddLotAsync(projectId, id, request);
            return lot is null ? NotFound() : StatusCode(StatusCodes.Status201Created, lot);
        });
    }
}
