using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// ---- requests: only the plant, the decision and the note. The project,
// population, time and everything else come from the route and the server. ----

public class SetDecisionRequest
{
    // keep | maybe | discard
    [Required]
    [StringLength(20)]
    public string Decision { get; set; } = null!;

    [StringLength(500)]
    public string? Note { get; set; }
}

public class BulkDecisionItem
{
    [Required]
    [StringLength(255)]
    public string PlantId { get; set; } = null!;

    // keep | maybe | discard, or null to clear the plant's decision.
    [StringLength(20)]
    public string? Decision { get; set; }
}

// Up to 1000 plants (a whole population) at once, all or nothing. No note: a
// plant's existing note stays as it is.
public class BulkDecisionsRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(1000)]
    public List<BulkDecisionItem> Items { get; set; } = null!;
}

// ---- responses ----

public class DecisionDto
{
    public string PlantId { get; set; } = null!;
    public string Decision { get; set; } = null!;
    public string? Note { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime DecidedAt { get; set; }
}

public class BulkDecisionsResultDto
{
    public int Saved { get; set; }
    public int Cleared { get; set; }
}

public class KeptPlantDto
{
    public string PlantId { get; set; } = null!;
    public string Tag { get; set; } = null!;
    public string? Note { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime DecidedAt { get; set; }

    // Self pollinations recorded for this plant, their seed lots, the counted
    // seed in them and how much of it was sown.
    public int SelfedCount { get; set; }

    // Cross pollinations (not selfs) with this plant as the mother or as the father.
    public int CrossedAsMotherCount { get; set; }
    public int CrossedAsFatherCount { get; set; }
    public int LotCount { get; set; }
    public int SeedCount { get; set; }
    public int SownCount { get; set; }
}

public class RankingDecisionCountsDto
{
    public int Keep { get; set; }
    public int Maybe { get; set; }
    public int Discard { get; set; }
    public int Undecided { get; set; }

    // Decided plants whose ranking changed since the decision (the "to review" list).
    public int ToReview { get; set; }
}

public class RankingTraitDto
{
    public int TraitId { get; set; }
    public string Name { get; set; } = null!;
    public string Type { get; set; } = null!;
    public int Weight { get; set; }

    // higher | lower | none, or null when not set.
    public string? Direction { get; set; }

    // Category traits: the label of the wanted value, or null.
    public string? DesiredLabel { get; set; }

    // scored | no_direction | no_desired_value | same_for_all | no_values | cut_only
    public string State { get; set; } = null!;
}

public class RankingMissingDto
{
    public int TraitId { get; set; }
    public string Name { get; set; } = null!;
}

public class RankingContributionDto
{
    public int TraitId { get; set; }
    public int Weight { get; set; }
    public decimal Score { get; set; }
    public object? Value { get; set; }
    public string? OptionLabel { get; set; }
}

public class RankingCutReasonDto
{
    public int TraitId { get; set; }
    public string TraitName { get; set; } = null!;

    // below_min | above_max | worse_than_level | not_required
    public string Rule { get; set; } = null!;
    public string ValueLabel { get; set; } = null!;
    public string LimitLabel { get; set; } = null!;
}

public class RankedPlantDecisionDto
{
    public string Decision { get; set; } = null!;
    public string? Note { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime DecidedAt { get; set; }

    // True when something that feeds the ranking changed after the decision
    // (a new observation, a changed target, a new plant). Coarse on purpose.
    public bool RankingChanged { get; set; }
}

public class RankedPlantDto
{
    public string PlantId { get; set; } = null!;
    public string Tag { get; set; } = null!;
    public int? Rank { get; set; }
    public decimal? Score { get; set; }
    public bool Incomplete { get; set; }
    public List<RankingMissingDto> Missing { get; set; } = new();
    public List<RankingContributionDto> Contributions { get; set; } = new();
    public List<RankingCutReasonDto> CutReasons { get; set; } = new();
    public RankedPlantDecisionDto? Decision { get; set; }

    // The plant's photos, as on PlantDto.
    public int PhotoCount { get; set; }
    public Guid? CoverPhotoId { get; set; }
}

public class RankingDto
{
    public int PopulationId { get; set; }
    public int PlantCount { get; set; }
    public int RankedCount { get; set; }
    public int CutCount { get; set; }
    public int ScoredTraitCount { get; set; }

    // The whole population, whatever the filters say.
    public RankingDecisionCountsDto DecisionCounts { get; set; } = new();
    public List<RankingTraitDto> Traits { get; set; } = new();

    // Only with includeOrder=true: every ranked (not cut) plant id in rank
    // order, across the whole population and unpaged. Null otherwise.
    public List<string>? RankedPlantIds { get; set; }
    public PagedResultDto<RankedPlantDto> Items { get; set; } = new();
}
