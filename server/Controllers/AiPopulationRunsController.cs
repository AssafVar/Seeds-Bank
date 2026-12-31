using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Controllers;

// Population AI runs (step 9, S4): propose traits, approve them, score again. Same gate as AiRunsController: 403
// when the route user is not the caller, 404 when the project is not theirs; the population and the run are then
// looked up inside that project, so a foreign id and a missing id answer the same. No admin path.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}")]
[ServiceFilter(typeof(AiRateLimitFilter))]
public class AiPopulationRunsController : OwnedResourceControllerBase
{
    private readonly IAiRunService _runs;

    public AiPopulationRunsController(IAiRunService runs, IProjectsService projectsService) : base(projectsService)
    {
        _runs = runs;
    }

    // 202 the queued run. 403 ai_consent_required, 404 (population), 409 no_photos / run_active,
    // 429 queue_full / daily_propose_limit / the rate limit, 503 ai_unavailable.
    [HttpPost("populations/{populationId:int}/ai/proposals")]
    [ServiceFilter(typeof(AiStartRateLimitFilter))]
    [RequestSizeLimit(1024)]
    public async Task<IActionResult> StartProposal(
        string userId, string projectId, int populationId, [FromBody] StartProposalRequest? request, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var run = await _runs.StartProposalAsync(userId, projectId, populationId, request?.NotifyByEmail ?? false, ct);
            return run is null ? NotFound() : StatusCode(StatusCodes.Status202Accepted, run);
        });
    }

    // 200 the newest proposal or score run of the population, 204 when it never had one, 404 population.
    [HttpGet("populations/{populationId:int}/ai/runs/latest")]
    public async Task<IActionResult> GetLatestPopulationRun(string userId, string projectId, int populationId, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        if (!await _runs.PopulationExistsAsync(projectId, populationId, ct)) return NotFound();
        var run = await _runs.LatestPopulationRunAsync(projectId, populationId, ct);
        return run is null ? NoContent() : Ok(run);
    }

    // 202 the queued score run. 400 (a trait that is not an AI trait of this project), 403, 404, 409, 429, 503.
    [HttpPost("populations/{populationId:int}/ai/scoring")]
    [ServiceFilter(typeof(AiStartRateLimitFilter))]
    [RequestSizeLimit(4096)]
    public async Task<IActionResult> StartScoring(
        string userId, string projectId, int populationId, [FromBody] StartScoringRequest request, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var run = await _runs.StartScoringAsync(userId, projectId, populationId, request, ct);
            return run is null ? NotFound() : StatusCode(StatusCodes.Status202Accepted, run);
        });
    }

    // 201 { scoreRun, traitIds }. 400 (validation, ai_trait_type), 403, 404 (run, or a trait to reuse), 409
    // not_awaiting_approval / name_taken / no_photos / run_active, 429, 503.
    [HttpPost("ai/runs/{runId:guid}/approve")]
    [ServiceFilter(typeof(AiStartRateLimitFilter))]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> Approve(
        string userId, string projectId, Guid runId, [FromBody] ApproveProposalRequest request, CancellationToken ct)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var result = await _runs.ApproveProposalAsync(userId, projectId, runId, request, ct);
            return result is null ? NotFound() : StatusCode(StatusCodes.Status201Created, result);
        });
    }
}
