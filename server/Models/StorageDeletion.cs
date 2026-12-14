using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

// One stored object that must be deleted. The outbox of the object storage: a photo row that
// goes away (by any path, including a database cascade) leaves its two keys here through a
// trigger, and StorageCleaner deletes the objects and then the entry. No endpoint reads it.
// Keys are never logged or sent to a client.
[Table("storage_deletions")]
public class StorageDeletion
{
    [Column("id")]
    public long Id { get; set; }

    [Column("object_key")]
    [MaxLength(300)]
    public string ObjectKey { get; set; } = null!;

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    // Failed delete attempts so far; at the limit the entry is left alone (and was logged once).
    [Column("attempts")]
    public int Attempts { get; set; }

    // Not tried before this time (a failing delete backs off).
    [Column("next_attempt_at")]
    public DateTime NextAttemptAt { get; set; } = DateTime.UtcNow;
}
