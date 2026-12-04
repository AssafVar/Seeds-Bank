using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

// A pollination: a mother and a father plant (the same plant is a self) on a
// day. It creates no plants. A parent that is deleted later keeps its tag as
// text (the plant id is nulled in the same save as the plant delete). Every
// id here is checked together with ProjectId by composite foreign keys.
[Table("pollinations")]
public class Pollination
{
    public const int MaxNoteLength = 500;

    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("mother_plant_id")]
    [MaxLength(255)]
    public string? MotherPlantId { get; set; }

    [Column("father_plant_id")]
    [MaxLength(255)]
    public string? FatherPlantId { get; set; }

    [Column("mother_removed_tag")]
    [MaxLength(40)]
    public string? MotherRemovedTag { get; set; }

    [Column("father_removed_tag")]
    [MaxLength(40)]
    public string? FatherRemovedTag { get; set; }

    [Column("is_self")]
    public bool IsSelf { get; set; }

    [Column("pollinated_on")]
    public DateOnly PollinatedOn { get; set; }

    [Column("note")]
    [MaxLength(MaxNoteLength)]
    public string? Note { get; set; }

    // The client's id of the "Mark selfed" request that made this row (replay and batch undo).
    [Column("batch_id")]
    public Guid? BatchId { get; set; }

    [Column("row_version")]
    public int RowVersion { get; set; } = 1;

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public ICollection<SeedLot> Lots { get; set; } = new List<SeedLot>();
}
