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

    Task<ObservationDto?> UpdateAsync(string projectId, string plantId, long observationId, UpdateObservationRequest request);
    Task<bool> DeleteAsync(string projectId, string plantId, long observationId);
}
