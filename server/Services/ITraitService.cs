using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

public enum DeleteTraitStatus
{
    NotFound,
    Deleted,
    HasObservations,
}

// ObservationCount is the number of observations the trait has (the 409
// answer) or that were deleted with it (the 200 answer).
public sealed record DeleteTraitResult(DeleteTraitStatus Status, int ObservationCount);

// Trait definitions of one project. Like IPlantService: every method takes the
// project id first and scopes every query by it (the controller has proved the
// caller owns the project). Null means "not found in this project"; rule
// violations throw PedigreeException.
public interface ITraitService
{
    Task<List<TraitDto>> GetTraitsAsync(string projectId, bool includeArchived);
    Task<TraitDto?> GetTraitAsync(string projectId, int traitId);
    Task<TraitDto> CreateAsync(string projectId, CreateTraitRequest request);
    Task<TraitDto?> UpdateAsync(string projectId, int traitId, UpdateTraitRequest request);
    // Replaces the trait's selection targets. Null: no such trait in this project.
    Task<TraitDto?> SetTargetAsync(string projectId, int traitId, TraitTargetRequest request);
    Task<DeleteTraitResult> DeleteAsync(string projectId, int traitId, bool confirm);
}
