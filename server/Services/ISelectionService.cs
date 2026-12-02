using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

// What the breeder wants a ranking list to show. Strings are the raw query
// values; the service checks them.
public sealed record RankingQuery(int Page, int PageSize, string? List, string? Decision, string? Sort, bool IncludeOrder = false);

// Ranking, decisions and the kept-plants read for one population. Every
// method takes the project id of an already verified owner and looks each id
// up together with it. Null results mean "not found" (an unknown or foreign
// population or plant, answered alike); rule violations throw
// PedigreeException.
public interface ISelectionService
{
    Task<RankingDto?> GetRankingAsync(string projectId, int populationId, RankingQuery query);

    Task<DecisionDto?> SetDecisionAsync(string projectId, int populationId, string plantId, SetDecisionRequest request);

    // False when the population or plant is not found. Clearing a plant that has no decision is fine.
    Task<bool> ClearDecisionAsync(string projectId, int populationId, string plantId);

    // All or nothing. Null when the population or any plant is not found.
    Task<BulkDecisionsResultDto?> BulkAsync(string projectId, int populationId, BulkDecisionsRequest request);

    // The plants the breeder decided to keep, a page at a time; null when the population is not found.
    Task<PagedResultDto<KeptPlantDto>?> GetKeptPageAsync(string projectId, int populationId, int page, int pageSize);

    // The same, whole and in tag order, for the self and cross steps. Takes
    // the project and population from the caller's own verified route, never
    // lists from a client.
    Task<IReadOnlyList<KeptPlantDto>> GetKeptPlantsAsync(string projectId, int populationId);
}
