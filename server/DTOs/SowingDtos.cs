using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// ---- requests: only what the breeder chooses. The project, the parents, the
// line each lot goes to, the sown count and every id of a created row come from
// the route and the server, never from the body. ----

public class SowingItemRequest
{
    [Required]
    public long? LotId { get; set; }

    // Seeds taken from this lot (1 to 1000). Checked again, before any sum, in the service.
    [Required]
    [Range(1, 1000)]
    public int? Quantity { get; set; }
}

// What the preview and the real sowing share.
public class SowingPlanRequest
{
    // 1 to 50 lots, each at most once; 1000 seedlings in all.
    [Required]
    [MinLength(1)]
    [MaxLength(50)]
    public List<SowingItemRequest> Items { get; set; } = null!;

    // Default: today (UTC). Not in the future.
    public DateOnly? SownOn { get; set; }

    // Spring, Summer, Autumn or Winter; the same season, year and field apply to every population of the sowing.
    [Required]
    [StringLength(20)]
    public string? Season { get; set; }

    public int? Year { get; set; }
    public int? FieldId { get; set; }

    // The seedlings stay in their parents' line. These two apply to the whole
    // sowing and only to a sowing from one pair of parents.
    public int? LineId { get; set; }
    public bool StartNewLine { get; set; }

    [StringLength(100)]
    public string? NewLineName { get; set; }
}

public class SowingRequest : SowingPlanRequest
{
    // The caller's own id for this request: a retry with the same id (same lots) is a replay.
    [Required]
    public Guid? ClientRequestId { get; set; }
}

public class SowingHistoryQuery
{
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 25;
}

// ---- responses ----

public class SowingItemDto
{
    public long LotId { get; set; }
    public long PollinationId { get; set; }
    public int Quantity { get; set; }

    // Seed left in the lot now (null while the count is to come).
    public int? Remaining { get; set; }
    public ParentRefDto? Mother { get; set; }
    public ParentRefDto? Father { get; set; }
}

public class SowingPopulationDto
{
    public int Id { get; set; }
    public int LineId { get; set; }
    public string LineName { get; set; } = null!;
    public string Name { get; set; } = null!;
    public string Label { get; set; } = null!;
    public string? Kind { get; set; }
    public int Generation { get; set; }

    // True when this sowing created the population (undo removes it again if it is empty).
    public bool Created { get; set; }
    public bool CreatedLine { get; set; }

    // This sowing's seedlings that are still in the project.
    public int PlantCount { get; set; }
    public string? FirstTag { get; set; }
    public string? LastTag { get; set; }
}

// Never lists the plants.
public class SowingDto
{
    public long Id { get; set; }
    public string ProjectId { get; set; } = null!;
    public DateOnly SownOn { get; set; }
    public int Total { get; set; }
    public Guid ClientRequestId { get; set; }

    // True when this answer is a retry's: the sowing already existed.
    public bool Replayed { get; set; }
    public List<SowingItemDto> Items { get; set; } = new();
    public List<SowingPopulationDto> Populations { get; set; } = new();
    public bool CanUndo { get; set; }
    public string? UndoBlockedReason { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }
}

public class SowingPreviewItemDto
{
    public long LotId { get; set; }
    public int Quantity { get; set; }
    public int Remaining { get; set; }
    public int RemainingAfter { get; set; }
    public ParentRefDto? Mother { get; set; }
    public ParentRefDto? Father { get; set; }
}

// One population the sowing would create or join.
public class SowingPreviewGroupDto
{
    public int? LineId { get; set; }
    public string LineName { get; set; } = null!;
    public bool StartsNewLine { get; set; }
    public string? Kind { get; set; }
    public int Generation { get; set; }
    public string Label { get; set; } = null!;
    public string PopulationName { get; set; } = null!;

    // creates | joins
    public string Action { get; set; } = null!;
    public int ExistingPlantCount { get; set; }
    public int PlantCount { get; set; }
    public string? FirstTag { get; set; }
    public string? LastTag { get; set; }
    public List<long> LotIds { get; set; } = new();
}

public class SowingPreviewDto
{
    public int Total { get; set; }
    public List<SowingPreviewItemDto> Items { get; set; } = new();
    public List<SowingPreviewGroupDto> Groups { get; set; } = new();
}

// One row of a lot's sowing history.
public class LotSowingDto
{
    public long SowingId { get; set; }
    public DateOnly SownOn { get; set; }

    // Taken from this lot, and the sowing's total.
    public int Quantity { get; set; }
    public int Total { get; set; }
    public List<string> Populations { get; set; } = new();

    // Where the seedlings went: the same populations, in the same order, with their line and generation label.
    public List<LotSowingGroupDto> Groups { get; set; } = new();

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }
}

public class LotSowingGroupDto
{
    public string LineName { get; set; } = null!;

    // The generation label, e.g. "S1"; empty for a population with no kind yet.
    public string Label { get; set; } = null!;

    // The same text as the matching entry of Populations.
    public string PopulationName { get; set; } = null!;
}
