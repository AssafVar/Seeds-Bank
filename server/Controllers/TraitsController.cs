using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Controllers;

[ApiController]
[Authorize]
[Route("api/projects/{userId}/{projectId}/traits")]
public class TraitsController : OwnedResourceControllerBase
{
    private readonly ITraitService _traits;

    public TraitsController(ITraitService traits, IProjectsService projectsService) : base(projectsService)
    {
        _traits = traits;
    }

    [HttpGet]
    public async Task<IActionResult> GetTraits(string userId, string projectId, [FromQuery] bool includeArchived = false)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return Ok(await _traits.GetTraitsAsync(projectId, includeArchived));
    }

    [HttpGet("{traitId:int}")]
    public async Task<IActionResult> GetTrait(string userId, string projectId, int traitId)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        var trait = await _traits.GetTraitAsync(projectId, traitId);
        return trait is null ? NotFound() : Ok(trait);
    }

    [HttpPost]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> CreateTrait(string userId, string projectId, CreateTraitRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
            StatusCode(StatusCodes.Status201Created, await _traits.CreateAsync(projectId, request)));
    }

    [HttpPut("{traitId:int}")]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> UpdateTrait(string userId, string projectId, int traitId, UpdateTraitRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var trait = await _traits.UpdateAsync(projectId, traitId, request);
            return trait is null ? NotFound() : Ok(trait);
        });
    }

    // The breeder's targets for ranking: a full replace, never part of the
    // trait edit above. Archived traits can be edited too.
    [HttpPut("{traitId:int}/target")]
    [RequestSizeLimit(65536)]
    public async Task<IActionResult> SetTarget(string userId, string projectId, int traitId, TraitTargetRequest request)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;
        return await GuardedAsync(async () =>
        {
            var trait = await _traits.SetTargetAsync(projectId, traitId, request);
            return trait is null ? NotFound() : Ok(trait);
        });
    }

    // Archiving (PUT archived) is the default way to retire a trait. Deleting
    // one that has observations needs confirm=true.
    [HttpDelete("{traitId:int}")]
    public async Task<IActionResult> DeleteTrait(string userId, string projectId, int traitId, [FromQuery] bool confirm = false)
    {
        if (await RejectUnlessOwnedProjectAsync(userId, projectId) is { } rejected) return rejected;

        var result = await _traits.DeleteAsync(projectId, traitId, confirm);
        return result.Status switch
        {
            DeleteTraitStatus.Deleted => Ok(new DeleteTraitResponse { ObservationsDeleted = result.ObservationCount }),
            DeleteTraitStatus.HasObservations => Conflict(new
            {
                message = "This trait has observations. Archive it to keep them, or confirm to delete them too.",
                field = (string?)null,
                code = Services.Pedigree.PedigreeCodes.HasObservations,
                observationCount = result.ObservationCount,
            }),
            _ => NotFound(),
        };
    }
}
