using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

// The Inventory and its lots. Every method takes the project id of an already
// verified owner and looks each id up together with it. Null or false means
// "not found" (an unknown or foreign id, answered alike); rule violations
// throw PedigreeException.
public interface ISeedLotService
{
    // One row per lot, plus one row per pollination that has no lot yet.
    Task<PagedResultDto<SeedLotDto>> GetInventoryAsync(string projectId, SeedLotQuery query);

    Task<SeedLotDto?> GetAsync(string projectId, long lotId);

    // Refused with below_sown when the new count is under what was already sown.
    Task<SeedLotDto?> UpdateAsync(string projectId, long lotId, SeedLotUpdateRequest request);

    // All or nothing; null never (an unknown lot is a 400 lot_not_found).
    Task<BulkCountsResultDto> SetCountsAsync(string projectId, BulkCountsRequest request);

    // The sowings that took seed from this lot, newest first. Null when the lot does not exist.
    Task<PagedResultDto<LotSowingDto>?> GetSowingsAsync(string projectId, long lotId, SowingHistoryQuery query);

    // False when not found; refused with has_sowings once any seed was sown.
    Task<bool> DeleteAsync(string projectId, long lotId);
}
