using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

// Observations of one plant. Every method takes the project id first and
// scopes every query by project and plant (observation ids are a global key,
// so they are never looked up alone). Null (or false) means "not found in this
// project and plant"; rule violations throw PedigreeException.
public interface IObservationService
{
    // Newest first. Null when the plant, or the trait filter, is not in the project.
    Task<PagedResultDto<ObservationDto>?> GetObservationsAsync(string projectId, string plantId, int? traitId, int page, int pageSize);

    // All or nothing. Null when the plant or any trait is not in the project.
    Task<List<ObservationDto>?> CreateAsync(string projectId, string plantId, CreateObservationsRequest request);

    // The same, and says whether every item was a replay of a value already stored (the call then answers 200,
    // not 201). A client id already stored with a different plant, trait or value throws client_id_conflict (409).
    Task<CreateObservationsResult?> CreateBatchAsync(string projectId, string plantId, CreateObservationsRequest request);

    // The offline queue: one answer per item, in order. A value that cannot be saved (plant deleted, trait
    // archived or gone, out of range, an id reused for another value) is refused for that item alone; the rest
    // is saved. A database failure applies nothing and throws a 503 (retry the whole batch).
    Task<SyncObservationsResponse> SyncAsync(string projectId, SyncObservationsRequest request);

    Task<ObservationDto?> UpdateAsync(string projectId, string plantId, long observationId, UpdateObservationRequest request);
    // Accepts an AI suggestion (no value: confirmed as it is) or replaces it with the breeder's own value (typed,
    // confirmed; validated like a typed one). Null when the observation is not this plant's or is not an AI
    // suggestion. Without a value it can be repeated safely.
    Task<ObservationDto?> ConfirmAsync(string projectId, string plantId, long observationId, ConfirmObservationRequest? request);

    Task<bool> DeleteAsync(string projectId, string plantId, long observationId);
}

public record CreateObservationsResult(List<ObservationDto> Items, bool AllReplayed);
