using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

// One choice of a scale or category trait. Scale: Position is the rank (low to
// high). Category: the display order.
[Table("trait_options")]
public class TraitOption
{
    [Key]
    [Column("id")]
    public int Id { get; set; }

    [Column("trait_id")]
    public int TraitId { get; set; }

    [Column("label")]
    [MaxLength(100)]
    public string Label { get; set; } = null!;

    [Column("position")]
    public int Position { get; set; }
}
