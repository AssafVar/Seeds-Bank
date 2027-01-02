using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

// The AI groups of one population (step 9, S5). Both methods take the project id of an already verified owner and
// look every id up with it. Null means "not found" (an unknown or foreign population); a trait that is not in the
// project is a 404 PedigreeException, and a bad parameter a 400 one. The trait list is raw: comma-separated ids.
public interface IGroupService
{
    Task<GroupsDto?> GetGroupsAsync(string projectId, int populationId, string? traitIds);

    // The plants of one group, a page at a time. key is a key from the summary, or "unsure" or "other".
    Task<PagedResultDto<GroupPlantDto>?> GetGroupPlantsAsync(
        string projectId, int populationId, string? traitIds, string? key, int page, int pageSize);
}
