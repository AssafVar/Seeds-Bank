using SeedsBank.Server.DTOs;

namespace SeedsBank.Server.Services;

// Sowing and its undo. Every method takes the project id of an already
// verified owner and looks each id up together with it. Null or false means
// "not found" (an unknown or foreign id, answered alike); rule violations
// throw PedigreeException.
public interface ISowingService
{
    // Read-only: where the seedlings would go and the tags they would get.
    Task<SowingPreviewDto> PreviewAsync(string projectId, SowingPlanRequest request);

    // All or nothing. A retry with the same ClientRequestId answers with the
    // first result (Replayed = true).
    Task<SowingDto> SowAsync(string projectId, SowingRequest request);

    Task<SowingDto?> GetAsync(string projectId, long sowingId);

    // Deletes exactly the seedlings of this sowing and returns the seed to its lots.
    // False when not found; undo_blocked (409) when a seedling already has data.
    Task<bool> UndoAsync(string projectId, long sowingId);
}
