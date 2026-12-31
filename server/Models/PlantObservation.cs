using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

public static class ObservationSources
{
    public const string Typed = "typed";
    public const string Measured = "measured";
    public const string AiSuggested = "ai_suggested";

    public static readonly string[] All = { Typed, Measured, AiSuggested };

    // What a client may send today. ai_suggested exists in the schema for a
    // later step and is refused on input.
    public static readonly string[] Writable = { Typed, Measured };
}

// One value of one trait on one plant on one day. Exactly one of the four
// value columns is set (a CHECK enforces it). ProjectId is denormalised so the
// composite foreign keys tie the plant and the trait to the same project.
[Table("plant_observations")]
public class PlantObservation
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("plant_id")]
    [MaxLength(255)]
    public string PlantId { get; set; } = null!;

    [Column("trait_id")]
    public int TraitId { get; set; }

    [Column("numeric_value")]
    public decimal? NumericValue { get; set; }

    [Column("text_value")]
    public string? TextValue { get; set; }

    [Column("bool_value")]
    public bool? BoolValue { get; set; }

    [Column("option_id")]
    public int? OptionId { get; set; }

    [Column("observed_on")]
    public DateOnly ObservedOn { get; set; }

    [Column("source")]
    public string Source { get; set; } = ObservationSources.Typed;

    [Column("confirmed")]
    public bool Confirmed { get; set; } = true;

    [Column("note")]
    [MaxLength(500)]
    public string? Note { get; set; }

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // The id the client made for this value (offline queue, retries). Unique per project; null for a value typed
    // without one. A retry with the same id finds the stored row instead of adding a second.
    [Column("client_id")]
    public Guid? ClientId { get; set; }

    // Step 9 (AI suggestions). Set only on an unconfirmed ai_suggested row, and cleared when the breeder confirms,
    // edits or replaces it: "low", "medium" or "high" (the model's own guess), one sentence of why, and the run
    // that wrote it (set to null by the database when that run is deleted).
    [Column("ai_confidence")]
    [MaxLength(6)]
    public string? AiConfidence { get; set; }

    [Column("ai_reason")]
    [MaxLength(300)]
    public string? AiReason { get; set; }

    [Column("ai_run_id")]
    public Guid? AiRunId { get; set; }

    // When the breeder confirmed an AI suggestion (accepted it or typed their own value over it). Null for every
    // other row. Lets a selection decision tell the ranking moved (CreatedAt of an AI row is the day it was suggested).
    [Column("confirmed_at")]
    public DateTime? ConfirmedAt { get; set; }
}
