using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

// One photo of one plant. PhotoId is chosen by the client (so a retry or an
// offline replay is recognised) and is only unique inside its project:
// the primary key is (project_id, photo_id). The bytes live in object storage
// under keys the server made up; the row keeps the keys and nothing else about
// the picture (no camera data, no file name).
//
// The database trigger plant_photos_queue_object_deletion (migration AddStorageDeletionOutbox) reads
// object_key and thumb_key by name: renaming either column needs a migration that redefines that function,
// or deleted photos stop queueing their objects for cleanup.
//
// TraitId is a soft link ("this photo shows trait X"): deleting the trait only
// clears it (the migration declares ON DELETE SET NULL (trait_id)).
[Table("plant_photos")]
public class PlantPhoto
{
    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("photo_id")]
    public Guid PhotoId { get; set; }

    [Column("plant_id")]
    [MaxLength(255)]
    public string PlantId { get; set; } = null!;

    [Column("trait_id")]
    public int? TraitId { get; set; }

    [Column("taken_on")]
    public DateOnly TakenOn { get; set; }

    [Column("caption")]
    [MaxLength(200)]
    public string? Caption { get; set; }

    // Display image and thumbnail. Never sent to a client.
    [Column("object_key")]
    [MaxLength(300)]
    public string ObjectKey { get; set; } = null!;

    [Column("thumb_key")]
    [MaxLength(300)]
    public string ThumbKey { get; set; } = null!;

    [Column("width")]
    public int Width { get; set; }

    [Column("height")]
    public int Height { get; set; }

    [Column("bytes")]
    public int Bytes { get; set; }

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
