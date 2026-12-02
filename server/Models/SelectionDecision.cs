using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

public static class SelectionDecisions
{
    public const string Keep = "keep";
    public const string Maybe = "maybe";
    public const string Discard = "discard";

    public static readonly string[] All = { Keep, Maybe, Discard };

    public const int MaxNoteLength = 500;
}

// The breeder's confirmed choice for one plant of one population: keep, maybe
// or discard, with an optional note. At most one per plant and population. No
// rank or score is stored (those are computed on demand). ProjectId is
// denormalised so the composite foreign keys tie the plant and the population
// to the decision's own project, and the plant to that population.
[Table("selection_decisions")]
public class SelectionDecision
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("population_id")]
    public int PopulationId { get; set; }

    [Column("plant_id")]
    [MaxLength(255)]
    public string PlantId { get; set; } = null!;

    [Column("decision")]
    public string Decision { get; set; } = null!;

    [Column("note")]
    [MaxLength(SelectionDecisions.MaxNoteLength)]
    public string? Note { get; set; }

    // UTC, set by the server on every write.
    [Column("decided_at")]
    public DateTime DecidedAt { get; set; } = DateTime.UtcNow;
}
