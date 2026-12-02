using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// Ranking and decisions for one population. Every action starts with the
// ownership gate; the population and every plant id are then looked up with
// the project, so a foreign id answers like one that does not exist.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/populations/{populationId:int}")]
public class SelectionController : OwnedResourceControllerBase
{
    private readonly ISelectionService _selection;

    public SelectionController(ISelectionService selection, IProjectsService projectsService) : base(projectsService)
    {
        _selection = selection;
    }

    // list: ranked | cut. decision: any | keep | maybe | discard | undecided | review
    // (decided plants whose ranking changed since). sort: rank | tag. includeOrder
    // adds every ranked plant id in rank order. The targets are never taken from the request.
    [HttpGet("ranking")]
    [ServiceFilter(typeof(SelectionRateLimitFilter))]
    public async Task<IActionResult> GetRanking(
        string userId, string projectId, int populationId,
        [FromQuery] int page = 1, [FromQuery] int pageSize = SelectionService.DefaultPageSize,
        [FromQuery] string? list = null, [FromQuery] string? decision = null, [FromQuery] string? sort = null,
        [FromQuery] bool includeOrder = false)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var ranking = await _selection.GetRankingAsync(projectId, populationId, new RankingQuery(page, pageSize, list, decision, sort, includeOrder));
            return ranking is null ? NotFound() : Ok(ranking);
        });
    }

    // A full replace of the plant's decision (an upsert).
    [HttpPut("decisions/{plantId}")]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(DecisionWriteRateLimitFilter))]
    public async Task<IActionResult> SetDecision(string userId, string projectId, int populationId, string plantId, SetDecisionRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var saved = await _selection.SetDecisionAsync(projectId, populationId, plantId, request);
            return saved is null ? NotFound() : Ok(saved);
        });
    }

    [HttpDelete("decisions/{plantId}")]
    [ServiceFilter(typeof(DecisionWriteRateLimitFilter))]
    public async Task<IActionResult> ClearDecision(string userId, string projectId, int populationId, string plantId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
            await _selection.ClearDecisionAsync(projectId, populationId, plantId) ? NoContent() : NotFound());
    }

    // All or nothing, up to 1000 plants.
    [HttpPost("decisions/bulk")]
    [RequestSizeLimit(524288)]
    [ServiceFilter(typeof(SelectionRateLimitFilter))]
    public async Task<IActionResult> BulkDecisions(string userId, string projectId, int populationId, BulkDecisionsRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var result = await _selection.BulkAsync(projectId, populationId, request);
            return result is null ? NotFound() : Ok(result);
        });
    }

    // The plants decided "keep" in this population (for the self and cross steps).
    [HttpGet("kept")]
    public async Task<IActionResult> GetKept(
        string userId, string projectId, int populationId,
        [FromQuery] int page = 1, [FromQuery] int pageSize = SelectionService.DefaultPageSize)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var kept = await _selection.GetKeptPageAsync(projectId, populationId, page, pageSize);
            return kept is null ? NotFound() : Ok(kept);
        });
    }
}
