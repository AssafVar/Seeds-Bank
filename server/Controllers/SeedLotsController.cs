using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

// The Inventory: seed lots (and pollinations not harvested yet). Every action
// starts with the ownership gate; every id is looked up with the project.
[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/seed-lots")]
public class SeedLotsController : OwnedResourceControllerBase
{
    private readonly ISeedLotService _lots;

    public SeedLotsController(ISeedLotService lots, IProjectsService projectsService) : base(projectsService)
    {
        _lots = lots;
    }

    [HttpGet]
    public async Task<IActionResult> GetInventory(string userId, string projectId, [FromQuery] SeedLotQuery query)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _lots.GetInventoryAsync(projectId, query)));
    }

    [HttpGet("{lotId:long}")]
    public async Task<IActionResult> GetLot(string userId, string projectId, long lotId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var lot = await _lots.GetAsync(projectId, lotId);
            return lot is null ? NotFound() : Ok(lot);
        });
    }

    // The sowings that took seed from this lot.
    [HttpGet("{lotId:long}/sowings")]
    public async Task<IActionResult> GetSowings(string userId, string projectId, long lotId, [FromQuery] SowingHistoryQuery query)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var page = await _lots.GetSowingsAsync(projectId, lotId, query);
            return page is null ? NotFound() : Ok(page);
        });
    }

    [HttpPut("{lotId:long}")]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> UpdateLot(string userId, string projectId, long lotId, SeedLotUpdateRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var lot = await _lots.UpdateAsync(projectId, lotId, request);
            return lot is null ? NotFound() : Ok(lot);
        });
    }

    // The Harvest day page: up to 200 counts, all or nothing.
    [HttpPost("counts")]
    [RequestSizeLimit(65536)]
    [ServiceFilter(typeof(SeedHeavyRateLimitFilter))]
    public async Task<IActionResult> SetCounts(string userId, string projectId, BulkCountsRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () => Ok(await _lots.SetCountsAsync(projectId, request)));
    }

    [HttpDelete("{lotId:long}")]
    [ServiceFilter(typeof(SeedLightRateLimitFilter))]
    public async Task<IActionResult> DeleteLot(string userId, string projectId, long lotId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
            await _lots.DeleteAsync(projectId, lotId) ? NoContent() : NotFound());
    }
}
