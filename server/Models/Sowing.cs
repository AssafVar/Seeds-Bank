using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

// One batch of seed sown: seed taken from one or several lots, turned into
// seedlings through the same placement and tag code as a plain create. A
// sowing is the unit of undo.
[Table("sowings")]
public class Sowing
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("sown_on")]
    public DateOnly SownOn { get; set; }

    // The seedlings made (1..1000); equals the sum of the items' quantities.
    [Column("total")]
    public int Total { get; set; }

    // The caller's own id for the request: a retry with the same id is a replay.
    [Column("client_request_id")]
    public Guid ClientRequestId { get; set; }

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public List<SowingItem> Items { get; set; } = new();
    public List<SowingPopulation> Populations { get; set; } = new();
}

// Seed taken from one lot. The seedlings made from it point back here
// (project_items.sowing_item_id): the handle for undo.
[Table("sowing_items")]
public class SowingItem
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("sowing_id")]
    public long SowingId { get; set; }

    public Sowing Sowing { get; set; } = null!;

    [Column("lot_id")]
    public long LotId { get; set; }

    [Column("quantity")]
    public int Quantity { get; set; }
}

// A population this sowing put plants in (one per line, kind and generation
// group), with whether the sowing created it, and whether it created the line.
// Undo deletes only what the sowing created, and only when it is empty.
[Table("sowing_populations")]
public class SowingPopulation
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("sowing_id")]
    public long SowingId { get; set; }

    public Sowing Sowing { get; set; } = null!;

    [Column("population_id")]
    public int PopulationId { get; set; }

    [Column("created_population")]
    public bool CreatedPopulation { get; set; }

    [Column("created_line")]
    public bool CreatedLine { get; set; }
}
