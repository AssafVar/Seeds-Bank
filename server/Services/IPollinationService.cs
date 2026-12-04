using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public enum SeedDeleteStatus { Deleted, NotFound }

// Pollinations and the lots added to them. Every method takes the project id
// of an already verified owner and looks each id up together with it. Null or
// NotFound means "not found" (an unknown or foreign id, answered alike); rule
// violations throw PedigreeException.
public interface IPollinationService
{
    // One self pollination per plant, all or nothing. A retry of the same
    // ClientBatchId with the same plants is a replay (Replayed = true).
    Task<SelfBatchResultDto> SelfBatchAsync(string projectId, SelfBatchRequest request);

    // Removes a batch's pollinations. Null when the batch is not found; refused (has_lots) once any lot exists.
    Task<bool> UndoBatchAsync(string projectId, Guid batchId);

    Task<PagedResultDto<PollinationDto>> GetPageAsync(string projectId, PollinationQuery query);

    Task<PollinationDto?> GetAsync(string projectId, long id);

    Task<PollinationDto?> UpdateAsync(string projectId, long id, PollinationUpdateRequest request);

    // Refused with has_sowings when any lot was sown, and with has_lots when
    // lots exist and the caller did not confirm the exact number it saw.
    Task<SeedDeleteStatus> DeleteAsync(string projectId, long id, bool confirm, int? expectedLotCount);

    // Null when the pollination is not found.
    Task<SeedLotDto?> AddLotAsync(string projectId, long pollinationId, SeedLotRequest request);
}
