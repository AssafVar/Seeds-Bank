using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// ---- sync: the offline queue of scores ----

// One queued score. Everything is untrusted input: it is checked exactly like a value typed online. The
// fields other than the ids bind as plain JSON on purpose: a wrong type, a bad date or a bad text refuses
// that item alone (invalid_input) and must not fail the whole batch with a 400.
public class SyncObservationItem
{
    // Required: made once on the phone when the score was tapped.
    public Guid ClientId { get; set; }
    public string? PlantId { get; set; }
    public JsonElement? TraitId { get; set; }
    public JsonElement? Value { get; set; }
    public JsonElement? OptionId { get; set; }
    public JsonElement? ObservedOn { get; set; }
    public JsonElement? Note { get; set; }
    public JsonElement? Source { get; set; }

    // The phone's clock when the score was tapped (an ISO date-time). Kept as the entry time (so the value
    // tapped last is the newest of its day) but clamped to the last 60 days up to now.
    public JsonElement? RecordedAt { get; set; }
}

public class SyncObservationsRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(100)]
    public List<SyncObservationItem> Items { get; set; } = new();
}

public static class SyncStatuses
{
    public const string Created = "created";
    public const string Replayed = "replayed";
    public const string Rejected = "rejected";
}

// One answer per request item, in the same order. Rejected is final for that item (the cause is in Code and
// Message); the rest of the batch is saved regardless.
public class SyncObservationResult
{
    public Guid ClientId { get; set; }
    public string Status { get; set; } = null!;
    public ObservationDto? Observation { get; set; }

    // How many OTHER values this plant has for this trait on this day (so the app can show "2 values").
    public int? SameDayCount { get; set; }
    public string? Code { get; set; }
    public string? Field { get; set; }
    public string? Message { get; set; }

    // True when the phone's clock (recordedAt) was outside the last 60 days or ahead of the server and was
    // moved to the nearest allowed time. Null otherwise.
    public bool? Clamped { get; set; }
}

public class SyncObservationsResponse
{
    public List<SyncObservationResult> Results { get; set; } = new();
}

// ---- bundle: what the phone keeps to score without a connection ----

public class OfflinePopulationDto
{
    public int Id { get; set; }
    public string Label { get; set; } = null!;
    public string Name { get; set; } = null!;
}

// Scoring data only: no targets, counts or owner data.
public class OfflineTraitDto
{
    public int Id { get; set; }
    public string Name { get; set; } = null!;
    public string Type { get; set; } = null!;
    public string? Unit { get; set; }
    public decimal? Min { get; set; }
    public decimal? Max { get; set; }
    public int DisplayOrder { get; set; }
    public List<OfflineTraitOptionDto> Options { get; set; } = new();
}

// Its own type so a field added to the full trait option (the AI note) can never reach the offline bundle.
public class OfflineTraitOptionDto
{
    public int Id { get; set; }
    public string Label { get; set; } = null!;
    public int Position { get; set; }
}

public class OfflinePlantDto
{
    public string PlantId { get; set; } = null!;
    public string Tag { get; set; } = null!;
    public string Label { get; set; } = null!;
    public int Version { get; set; }
    public List<LatestValueDto> Traits { get; set; } = new();
    public int PhotoCount { get; set; }
}

public class OfflineBundleDto
{
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime ServerTime { get; set; }
    public string ProjectId { get; set; } = null!;
    public OfflinePopulationDto Population { get; set; } = null!;

    // Non-archived traits, repeated on every page so any page is self-sufficient.
    public List<OfflineTraitDto> Traits { get; set; } = new();
    public PagedResultDto<OfflinePlantDto> Plants { get; set; } = null!;
}
