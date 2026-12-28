using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/plants/{plantId}/observations")]
public class ObservationsController : OwnedResourceControllerBase
{
    private readonly IObservationService _observations;

    public ObservationsController(IObservationService observations, IProjectsService projectsService) : base(projectsService)
    {
        _observations = observations;
    }

    [HttpGet]
    public async Task<IActionResult> GetObservations(
        string userId, string projectId, string plantId, [FromQuery] int? traitId, [FromQuery] int page = 1, [FromQuery] int pageSize = 25)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var result = await _observations.GetObservationsAsync(projectId, plantId, traitId, page, pageSize);
        return result is null ? NotFound() : Ok(result);
    }

    [HttpPost]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> CreateObservations(string userId, string projectId, string plantId, CreateObservationsRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var created = await _observations.CreateBatchAsync(projectId, plantId, request);
            // 200 when every item was a replay of a value already stored, 201 when something was added.
            return created is null ? NotFound() : StatusCode(created.AllReplayed ? StatusCodes.Status200OK : StatusCodes.Status201Created, created.Items);
        });
    }

    [HttpPut("{observationId:long}")]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> UpdateObservation(
        string userId, string projectId, string plantId, long observationId, UpdateObservationRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var updated = await _observations.UpdateAsync(projectId, plantId, observationId, request);
            return updated is null ? NotFound() : Ok(updated);
        });
    }

    // 200 the confirmed observation; 404 when it is not this plant's or not an AI suggestion; 400/409 like an edit.
    [HttpPost("{observationId:long}/confirm")]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> ConfirmObservation(
        string userId, string projectId, string plantId, long observationId, [FromBody] ConfirmObservationRequest? request = null)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var confirmed = await _observations.ConfirmAsync(projectId, plantId, observationId, request);
            return confirmed is null ? NotFound() : Ok(confirmed);
        });
    }

    [HttpDelete("{observationId:long}")]
    public async Task<IActionResult> DeleteObservation(string userId, string projectId, string plantId, long observationId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await _observations.DeleteAsync(projectId, plantId, observationId) ? NoContent() : NotFound();
    }
}
