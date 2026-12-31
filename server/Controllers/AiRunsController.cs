using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Controllers;

// AI runs of a project (step 9). Every action starts with the ownership gate (403 when the route user is not the
// caller, 404 when the project is not theirs); the plant and the run are then looked up inside that project, so a
// foreign id and a missing id answer the same. No admin path: an admin token gets 403/404 like anyone else.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}")]
[ServiceFilter(typeof(AiRateLimitFilter))]
public class AiRunsController : OwnedResourceControllerBase
{
    private readonly IAiRunService _runs;

    public AiRunsController(IAiRunService runs, IProjectsService projectsService) : base(projectsService)
    {
        _runs = runs;
    }

    // 202 the queued run. 403 ai_consent_required, 404 (plant), 400 (traits), 409 no_photos / run_active,
    // 429 queue_full or the rate limit, 503 ai_unavailable.
    [HttpPost("plants/{plantId}/ai/suggestions")]
    [ServiceFilter(typeof(AiStartRateLimitFilter))]
    [RequestSizeLimit(4096)]
    public async Task<IActionResult> StartPlantSuggestions(
        string userId, string projectId, string plantId, [FromBody] StartPlantSuggestionsRequest? request, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var run = await _runs.StartPlantRunAsync(userId, projectId, plantId, request?.TraitIds, ct);
            return run is null ? NotFound() : StatusCode(StatusCodes.Status202Accepted, run);
        });
    }

    // 200 the newest single-plant run of the plant, 204 when it never had one, 404 plant.
    [HttpGet("plants/{plantId}/ai/runs/latest")]
    public async Task<IActionResult> GetLatestPlantRun(string userId, string projectId, string plantId, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var exists = await _runs.PlantExistsAsync(projectId, plantId, ct);
        if (!exists) return NotFound();
        var run = await _runs.LatestPlantRunAsync(projectId, plantId, ct);
        return run is null ? NoContent() : Ok(run);
    }

    [HttpGet("ai/runs/{runId:guid}")]
    public async Task<IActionResult> GetRun(string userId, string projectId, Guid runId, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var run = await _runs.GetRunAsync(projectId, runId, ct);
        return run is null ? NotFound() : Ok(run);
    }

    // 204 (also when the run had already ended), 404.
    [HttpPost("ai/runs/{runId:guid}/cancel")]
    public async Task<IActionResult> CancelRun(string userId, string projectId, Guid runId, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await _runs.CancelAsync(projectId, runId, ct) ? NoContent() : NotFound();
    }

    // 202 the run, queued again. 409 run_active / nothing_to_retry, 403 ai_consent_required, 404, 429, 503.
    [HttpPost("ai/runs/{runId:guid}/retry-failed")]
    [ServiceFilter(typeof(AiStartRateLimitFilter))]
    public async Task<IActionResult> RetryFailed(string userId, string projectId, Guid runId, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var run = await _runs.RetryFailedAsync(userId, projectId, runId, ct);
            return run is null ? NotFound() : StatusCode(StatusCodes.Status202Accepted, run);
        });
    }
}
