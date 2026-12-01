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

    public List<TraitOption> Options { get; set; } = new();
}
