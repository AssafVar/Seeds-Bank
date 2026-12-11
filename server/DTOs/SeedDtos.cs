using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// ---- requests: only what the breeder chooses. The project, the parents, the
// self flag, the sown count, ids of related rows and versions of other rows
// come from the route and the server, never from the body. ----

// "Mark selfed": one self pollination per plant, all or nothing.
public class SelfBatchRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(1000)]
    public List<string> PlantIds { get; set; } = null!;

    // Default: today (UTC). Not in the future.
    public DateOnly? PollinatedOn { get; set; }

    // The caller's own id for this request: a retry with the same id (same plants) is a replay.
    [Required]
    public Guid? ClientBatchId { get; set; }

    // Record again plants that already have a self pollination.
    public bool AllowRepeat { get; set; }

    // The population the plants were kept in; every plant must still be there with a keep decision.
    [Required]
    public int? ExpectKeepInPopulationId { get; set; }
}

// "Record crosses": one father onto many mothers, all or nothing. The father's
// population is read from the father plant, never sent.
public class CrossBatchRequest
{
    [Required]
    [StringLength(255)]
    public string? FatherPlantId { get; set; }

    [Required]
    [MinLength(1)]
    [MaxLength(500)]
    public List<string> MotherPlantIds { get; set; } = null!;

    // Also record father x each mother (the father plays mother in those rows).
    public bool AlsoReverse { get; set; }

    // Default: today (UTC). Not in the future.
    public DateOnly? PollinatedOn { get; set; }

    // The caller's own id for this request: a retry with the same id (same plants) is a replay.
    [Required]
    public Guid? ClientBatchId { get; set; }

    // Record again pairs that were already crossed in the same direction.
    public bool AllowRepeat { get; set; }

    // The population the MOTHERS were kept in; every mother must still be there with a keep decision.
    [Required]
    public int? ExpectKeepInPopulationId { get; set; }
}

// "Becomes" for a cross before it is saved. Read only.
public class CrossPreviewRequest
{
    [Required]
    [StringLength(255)]
    public string? FatherPlantId { get; set; }

    [Required]
    [MinLength(1)]
    [MaxLength(500)]
    public List<string> MotherPlantIds { get; set; } = null!;

    public bool AlsoReverse { get; set; }
}

public class PollinationUpdateRequest
{
    [Required]
    public DateOnly? PollinatedOn { get; set; }

    [StringLength(500)]
    public string? Note { get; set; }

    [Required]
    public int? Version { get; set; }
}

// Every field is optional: no count means "count later".
public class SeedLotRequest
{
    public DateOnly? HarvestedOn { get; set; }

    [Range(0, 100_000)]
    public int? SeedCount { get; set; }

    [StringLength(100)]
    public string? Storage { get; set; }

    [StringLength(500)]
    public string? Note { get; set; }
}

// A full replace of the editable fields, with the lot's version.
public class SeedLotUpdateRequest : SeedLotRequest
{
    [Required]
    public int? Version { get; set; }
}

// Exactly one of LotId (set the count of a lot) or PollinationId (create the
// first lot of a pollination that has none). The service checks which.
public class BulkCountItem
{
    public long? LotId { get; set; }

    public long? PollinationId { get; set; }

    [Required]
    [Range(0, 100_000)]
    public int? SeedCount { get; set; }

    // A lot item: kept as it is when left out. A pollination item: the new lot's
    // harvest day, today (UTC) when left out.
    public DateOnly? HarvestedOn { get; set; }

    // Required for a lot item; ignored for a pollination item.
    public int? Version { get; set; }
}

// The Harvest day page: up to 200 counts, all or nothing.
public class BulkCountsRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(200)]
    public List<BulkCountItem> Items { get; set; } = null!;
}

// ---- queries (raw strings; the service checks them against a whitelist) ----

public class SeedLotQuery
{
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
    public string? Q { get; set; }

    // all | hasSeed | empty | countLater | notHarvested | toCount (countLater or notHarvested)
    public string? Status { get; set; }
    public long? PollinationId { get; set; }
    [StringLength(255)]
    public string? PlantId { get; set; }

    // harvest (default) | remaining | parent | created
    public string? Sort { get; set; }
}

public class PollinationQuery
{
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
    public string? Q { get; set; }

    // all | awaitingHarvest | harvested
    public string? Status { get; set; }
    [StringLength(255)]
    public string? PlantId { get; set; }

    // date (default, newest first) | created | parent
    public string? Sort { get; set; }
}

// ---- responses ----

// What the seedlings of a lot would be: the same answer the placement preview gives.
public class SeedPlacementDto
{
    public string LineName { get; set; } = null!;
    public bool StartsNewLine { get; set; }
    public string Kind { get; set; } = null!;
    public int Generation { get; set; }
    public string Label { get; set; } = null!;
}

// One Inventory row: a seed lot, or (LotId null) a pollination that has no
// harvest yet. PollinationId is always set.
public class SeedLotDto
{
    public long PollinationId { get; set; }
    public long? LotId { get; set; }
    public string ProjectId { get; set; } = null!;
    public ParentRefDto? Mother { get; set; }
    public ParentRefDto? Father { get; set; }
    public bool IsSelf { get; set; }
    public DateOnly PollinatedOn { get; set; }
    public DateOnly? HarvestedOn { get; set; }
    public int? SeedCount { get; set; }
    public int SownCount { get; set; }

    // SeedCount - SownCount; null while the count is to come.
    public int? Remaining { get; set; }

    // hasSeed | empty | countLater | notHarvested
    public string Status { get; set; } = null!;
    public string? Storage { get; set; }

    // The LOT's note (null on a row with no lot). The pollination's note is PollinationNote.
    public string? Note { get; set; }
    public string? PollinationNote { get; set; }
    public bool CanDelete { get; set; }

    // The LOT's version, for editing the lot (null on a row with no lot).
    // The pollination's version, for editing the pollination, is PollinationVersion.
    public int? Version { get; set; }
    public int PollinationVersion { get; set; }

    // Null when a parent was removed (the seed cannot be sown).
    public SeedPlacementDto? Becomes { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }
}

public class PollinationDto
{
    public long Id { get; set; }
    public string ProjectId { get; set; } = null!;
    public ParentRefDto? Mother { get; set; }
    public ParentRefDto? Father { get; set; }
    public bool IsSelf { get; set; }
    public DateOnly PollinatedOn { get; set; }
    public string? Note { get; set; }
    public Guid? BatchId { get; set; }

    // awaitingHarvest (no lot yet) | harvested
    public string Status { get; set; } = null!;
    public int LotCount { get; set; }
    public int UncountedLotCount { get; set; }

    // Sum over the counted lots.
    public int SeedCount { get; set; }
    public int SownCount { get; set; }
    public int Version { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }

    // Only on the single read.
    public List<SeedLotDto>? Lots { get; set; }
}

public class SelfBatchResultDto
{
    public Guid BatchId { get; set; }
    public bool Replayed { get; set; }
    public List<PollinationDto> Pollinations { get; set; } = new();
}

public class BulkCountsResultDto
{
    public List<SeedLotDto> Items { get; set; } = new();
}

// One directional pair that was already recorded (the already_crossed answer).
public class RepeatedPairDto
{
    public string MotherPlantId { get; set; } = null!;
    public string MotherTag { get; set; } = null!;
    public string FatherPlantId { get; set; } = null!;
    public string FatherTag { get; set; } = null!;
    public DateOnly LastPollinatedOn { get; set; }
    public int Times { get; set; }
}

public class CrossPreviewItemDto
{
    public string MotherPlantId { get; set; } = null!;
    public string FatherPlantId { get; set; } = null!;

    // forward | reverse
    public string Direction { get; set; } = null!;
    public SeedPlacementDto Becomes { get; set; } = null!;
}

public class CrossPreviewResultDto
{
    public List<CrossPreviewItemDto> Items { get; set; } = new();
}

public class FatherCandidateQuery
{
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
    public string? Q { get; set; }
    public int? PopulationId { get; set; }
}

// A plant kept in its own population of the project: a possible father.
public class FatherCandidateDto
{
    public string PlantId { get; set; } = null!;
    public string Tag { get; set; } = null!;
    public int PopulationId { get; set; }
    public string PopulationName { get; set; } = null!;
    public string LineName { get; set; } = null!;
    public string? Label { get; set; }
    public string? Note { get; set; }
    public int CrossedAsFatherCount { get; set; }
}
