using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// POST plants/{plantId}/ai/suggestions. TraitIds is optional: left out it means every AI-enabled trait of the
// project. Nothing else is bindable (the plant is the route's, the user is the token's).
public class StartPlantSuggestionsRequest
{
    [MaxLength(12)]
    public List<int>? TraitIds { get; set; }
}

// An AI run as the client sees it. Counts are of this run's own plants. QueuedAhead is a bare number (runs of
// anybody waiting before this one): nothing else about other users is exposed.
public class AiRunDto
{
    public Guid Id { get; set; }
    public string Kind { get; set; } = null!;
    public string Status { get; set; } = null!;
    public int? PopulationId { get; set; }

    // The plant of a single-plant run.
    public string? PlantId { get; set; }

    public int Total { get; set; }
    public int Done { get; set; }
    public int Failed { get; set; }
    public int Skipped { get; set; }

    // Plants of a big run that have not joined the queue yet (they are part of Total). 0 for most runs.
    public int Waiting { get; set; }

    public int QueuedAhead { get; set; }
    public int? EstimatedMinutes { get; set; }

    [JsonConverter(typeof(UtcNullableDateTimeConverter))]
    public DateTime? PausedUntil { get; set; }

    // A stable code (never free text): timeout, empty, ai_unavailable, consent_withdrawn, ...
    public string? ErrorCode { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime QueuedAt { get; set; }

    [JsonConverter(typeof(UtcNullableDateTimeConverter))]
    public DateTime? StartedAt { get; set; }

    [JsonConverter(typeof(UtcNullableDateTimeConverter))]
    public DateTime? FinishedAt { get; set; }

    public List<int> TraitIds { get; set; } = new();

    // Whether the person ticked "Email me when it is ready" for this run.
    public bool NotifyByEmail { get; set; }

    // A propose run's draft traits, only while it is awaiting approval (step 9, S4).
    public JsonElement? Proposal { get; set; }
}
