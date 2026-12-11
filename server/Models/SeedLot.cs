using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace SeedsBank.Server.Models;

public static class SeedLimits
{
    public const int MaxSeedCount = 100_000;
    public const int MaxStorageLength = 100;
    public const int MaxSelfBatch = 1_000;
    public const int MaxCrossMothers = 500;
    public const int MaxRepeatedPairs = 50;
    public const int MaxBulkCounts = 200;
    public const int MaxSowingTotal = 1_000;
}

public static class SeedLotStatuses
{
    public const string HasSeed = "hasSeed";
    public const string Empty = "empty";
    public const string CountLater = "countLater";
    public const string NotHarvested = "notHarvested";

    // A filter only (never a row's status): countLater and notHarvested together, for the Harvest day page.
    public const string ToCount = "toCount";

    public static readonly string[] Filters = { "all", HasSeed, Empty, CountLater, NotHarvested, ToCount };
}

// One harvest of a pollination. SeedCount is null while the count is still to
// come ("count later"). SownCount is stored so the over-sowing guard can be a
// single conditional UPDATE; it equals the sum of the lot's sowing items.
[Table("seed_lots")]
public class SeedLot
{
    [Key]
    [Column("id")]
    public long Id { get; set; }

    [Column("project_id")]
    [MaxLength(255)]
    public string ProjectId { get; set; } = null!;

    [Column("pollination_id")]
    public long PollinationId { get; set; }

    public Pollination Pollination { get; set; } = null!;

    [Column("harvested_on")]
    public DateOnly? HarvestedOn { get; set; }

    [Column("seed_count")]
    public int? SeedCount { get; set; }

    [Column("sown_count")]
    public int SownCount { get; set; }

    [Column("storage_location")]
    public string? StorageLocation { get; set; }

    [Column("note")]
    [MaxLength(Pollination.MaxNoteLength)]
    public string? Note { get; set; }

    [Column("row_version")]
    public int RowVersion { get; set; } = 1;

    [Column("created_at")]
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
}
