using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// The AI groups of one population (step 9, S5), read only. Same gate as SelectionController: 403 when the route user
// is not the caller, 404 when the project is not theirs; the population and every trait are then looked up inside that
// project, so a foreign id answers like one that does not exist. No admin path. Picking plants from a group uses the
// existing POST .../decisions/bulk.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/populations/{populationId:int}/groups")]
[ServiceFilter(typeof(SelectionRateLimitFilter))]
public class GroupsController : OwnedResourceControllerBase
{
    private readonly IGroupService _groups;

    public GroupsController(IGroupService groups, IProjectsService projectsService) : base(projectsService)
    {
        _groups = groups;
    }

    // traitIds: comma-separated, at most 6 (default: the AI traits with a value in this population that
    // are not marked less reliable).
    // 400 too many or bad ids, 404 population or trait not found.
    [HttpGet]
    public async Task<IActionResult> GetGroups(string userId, string projectId, int populationId, [FromQuery] string? traitIds = null)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var groups = await _groups.GetGroupsAsync(projectId, populationId, traitIds);
            return groups is null ? NotFound() : Ok(groups);
        });
    }

    // key: a group key from the summary, "unsure" or "other". pageSize at most 100.
    [HttpGet("plants")]
    public async Task<IActionResult> GetGroupPlants(
        string userId, string projectId, int populationId,
        [FromQuery] string? traitIds = null, [FromQuery] string? key = null,
        [FromQuery] int page = 1, [FromQuery] int pageSize = GroupService.DefaultPageSize)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var plants = await _groups.GetGroupPlantsAsync(projectId, populationId, traitIds, key, page, pageSize);
            return plants is null ? NotFound() : Ok(plants);
        });
    }
}
