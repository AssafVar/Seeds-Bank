using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// Value is the number, text or boolean of a number, text or boolean trait; for
// a scale or category trait it is null and OptionId / OptionLabel say which choice.
public class ObservationDto
{
    public long Id { get; set; }
    public string PlantId { get; set; } = null!;
    public int TraitId { get; set; }
    public object? Value { get; set; }
    public int? OptionId { get; set; }
    public string? OptionLabel { get; set; }
    public DateOnly ObservedOn { get; set; }
    public string Source { get; set; } = null!;
    public bool Confirmed { get; set; }
    public string? Note { get; set; }
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }

    // The id the client sent with the value, or null.
    public Guid? ClientId { get; set; }

    // Only on an AI suggestion nobody has confirmed: the model's own guess ("low", "medium", "high"; not checked by
    // anyone) and its one-sentence reason. Null for every other value.
    public string? AiConfidence { get; set; }
    public string? AiReason { get; set; }
}

// The newest observation of one trait on a plant (newest = latest observed
// day, then latest entry, then highest id).
public class LatestValueDto
{
    public int TraitId { get; set; }
    public long ObservationId { get; set; }
    public object? Value { get; set; }
    public int? OptionId { get; set; }
    public string? OptionLabel { get; set; }
    public DateOnly ObservedOn { get; set; }
    public string Source { get; set; } = null!;
    public bool Confirmed { get; set; }
}

// Plant, project, id, confirmed and created-at are not bindable: extra JSON
// fields are ignored. The value is read by its JSON kind, never coerced.
public class ObservationInput
{
    public int TraitId { get; set; }

    // number, text or boolean traits.
    public JsonElement? Value { get; set; }

    // scale and category traits: an option of that trait.
    public int? OptionId { get; set; }

    // Default: today (UTC). At most one day ahead.
    public DateOnly? ObservedOn { get; set; }

    [StringLength(500)]
    public string? Note { get; set; }

    // typed (default) or measured.
    [StringLength(20)]
    public string? Source { get; set; }

    // Optional. An id the client makes once per value: sending the same item again (a retry after a lost
    // answer) returns the stored value instead of adding a second. Unique per project.
    public Guid? ClientId { get; set; }
}

// Confirm an AI suggestion. Leave both empty to accept it as it is; send the value (or optionId for a scale or
// category trait) to replace it with the breeder's own. Nothing else is bindable.
public class ConfirmObservationRequest
{
    public JsonElement? Value { get; set; }
    public int? OptionId { get; set; }
}

public class CreateObservationsRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(50)]
    public List<ObservationInput> Items { get; set; } = new();
}

// Replaces the value (the trait stays). A null ObservedOn or Source keeps the
// current one; a null Note clears it.
public class UpdateObservationRequest
{
    public JsonElement? Value { get; set; }
    public int? OptionId { get; set; }
    public DateOnly? ObservedOn { get; set; }

    [StringLength(500)]
    public string? Note { get; set; }

    [StringLength(20)]
    public string? Source { get; set; }
}
