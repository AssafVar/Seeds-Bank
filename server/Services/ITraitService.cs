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

    // Step 9, S4: the approval of an AI proposal. A new trait with "AI can suggest" on, the "less reliable" flag from
    // the server's rule (never the client's), and the same validators as a trait the breeder creates by hand.
    Task<TraitDto> CreateFromProposalAsync(string projectId, ProposalTraitSpec spec);

    // Reuse a trait the project already has: turns "AI can suggest" on and fills only EMPTY hints. Null: no such
    // trait in this project. 400 when it is archived, of another type or has other options.
    Task<TraitDto?> AdoptForAiAsync(string projectId, int traitId, ProposalTraitSpec spec);
}

// What an approved proposal item asks of the trait service. Options are in order, label and optional hint.
public sealed record ProposalTraitSpec(
    string Name, string Type, string? HowToJudge, bool LessReliable, IReadOnlyList<(string Label, string? Note)> Options);
