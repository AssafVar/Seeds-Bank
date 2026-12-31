using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

// POST populations/{populationId}/ai/proposals. Nothing else is bindable: the population is the route's, the user
// is the token's.
public class StartProposalRequest
{
    public bool NotifyByEmail { get; set; }
}

// POST populations/{populationId}/ai/scoring: score the population again, or a next generation, with traits that
// already exist. Every id must be one of this project's AI traits.
public class StartScoringRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(12)]
    public List<int>? TraitIds { get; set; }

    public bool NotifyByEmail { get; set; }
}

// POST ai/runs/{runId}/approve. The body is what the breeder edited, NOT the stored proposal: the server checks
// every field again and takes the kind and the "less reliable" flag from the stored proposal (found by Key), never
// from here.
public class ApproveProposalRequest
{
    [Required]
    [MinLength(1)]
    [MaxLength(8)]
    public List<ApproveTraitRequest?>? Traits { get; set; }

    public bool NotifyByEmail { get; set; }
}

public class ApproveTraitRequest
{
    // The key the proposal gave this trait ("t1", ...).
    [Required]
    [StringLength(40)]
    public string Key { get; set; } = null!;

    [Required]
    [StringLength(100)]
    public string Name { get; set; } = null!;

    // category | scale | boolean.
    [Required]
    [StringLength(20)]
    public string Type { get; set; } = null!;

    [StringLength(300)]
    public string? HowToJudge { get; set; }

    [MaxLength(30)]
    public List<ApproveOptionRequest?>? Options { get; set; }

    // Reuse a trait this project already has (same type and same options) instead of creating one.
    public int? ExistingTraitId { get; set; }
}

public class ApproveOptionRequest
{
    [Required]
    [StringLength(100)]
    public string Label { get; set; } = null!;

    [StringLength(300)]
    public string? Note { get; set; }
}

public class ApproveProposalResponse
{
    public AiRunDto ScoreRun { get; set; } = null!;
    public List<int> TraitIds { get; set; } = new();
}
