using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

public static class TraitTypes
{
    public const string Number = "number";
    public const string Scale = "scale";
    public const string Category = "category";
    public const string Boolean = "boolean";
    public const string Text = "text";

    public static readonly string[] All = { Number, Scale, Category, Boolean, Text };

    // The types whose values are chosen from the trait's options.
    public static bool UsesOptions(string type) => type is Scale or Category;
}

public static class TraitDirections
{
    public const string Higher = "higher";
    public const string Lower = "lower";
    public const string None = "none";

    public static readonly string[] All = { Higher, Lower, None };

    // A direction ("which end is better") only means something for these.
    public static bool Allowed(string type) => type is TraitTypes.Number or TraitTypes.Scale or TraitTypes.Boolean;
}

// A measurable trait a project's breeder defines (fruit weight, flavour, ...).
// The type never changes after creation. Observations of it live in
// plant_observations.
[Table("trait_definitions")]
public class TraitDefinition
{
    [Key]
    [Column("id")]
    public int Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    // Unique per project, case-insensitive (citext), archived traits included.
    [Column("name")]
    [MaxLength(100)]
    public string Name { get; set; } = null!;

    [Column("type")]
    public string Type { get; set; } = null!;

    [Column("unit")]
    [MaxLength(20)]
    public string? Unit { get; set; }

    [Column("min_value")]
    public decimal? MinValue { get; set; }

    [Column("max_value")]
    public decimal? MaxValue { get; set; }

    // Stored for the ranking step; nothing reads it yet.
    [Column("direction")]
    public string? Direction { get; set; }

    [Column("display_order")]
    public int DisplayOrder { get; set; }

    [Column("is_archived")]
    public bool IsArchived { get; set; }

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // ---- selection targets (step 4): one set per project, replaced as a whole ----

    // 0 = the trait does not count in the ranking; 1..5 = how much it counts.
    [Column("weight")]
    public short Weight { get; set; }

    // Category traits: the value the breeder wants (full marks; any other 0).
    [Column("desired_option_id")]
    public int? DesiredOptionId { get; set; }

    // Number traits: hard limits (a plant outside them is cut).
    [Column("cut_min")]
    public decimal? CutMin { get; set; }

    [Column("cut_max")]
    public decimal? CutMax { get; set; }

    // Scale: cut a plant that is WORSE than this level, following the trait's
    // direction (higher: position below it; lower: position above it; the cut
    // does nothing while direction is unset or none). Stored whatever the
    // direction is now, since direction is edited separately and can change.
    // Category: the only option allowed ("must be X").
    [Column("cut_option_id")]
    public int? CutOptionId { get; set; }

    // Boolean: the value a plant must have.
    [Column("cut_bool")]
    public bool? CutBool { get; set; }

    // Set on every target save (UTC); lets a decision tell the targets moved.
    [Column("targets_updated_at")]
    public DateTime? TargetsUpdatedAt { get; set; }

    // ---- AI suggestions (step 9) ----

    // The breeder lets the AI suggest this trait's value from photos. Only scale, category and boolean traits
    // (a photo cannot give a number or free text); a CHECK enforces it.
    [Column("ai_suggest")]
    public bool AiSuggest { get; set; }

    // Server-set only (never from a client request): the trait comes from leaf or whole-plant photos, which
    // the AI judges less well.
    [Column("ai_less_reliable")]
    public bool AiLessReliable { get; set; }

    // "How to judge this from a photo", plain text, at most 300 characters. Untrusted text for the model.
    [Column("ai_how_to_judge")]
    [MaxLength(300)]
    public string? AiHowToJudge { get; set; }

    public List<TraitOption> Options { get; set; } = new();
}
