using System.ComponentModel.DataAnnotations;

namespace SeedsBank.Server.DTOs;

public class TraitOptionDto
{
    public int Id { get; set; }
    public string Label { get; set; } = null!;
    public int Position { get; set; }

    // A hint for the AI on what this option looks like; null when there is none.
    public string? AiNote { get; set; }
}

public class TraitDto
{
    public int Id { get; set; }
    public string Name { get; set; } = null!;
    public string Type { get; set; } = null!;
    public string? Unit { get; set; }
    public decimal? Min { get; set; }
    public decimal? Max { get; set; }
    public string? Direction { get; set; }
    public int DisplayOrder { get; set; }
    public bool Archived { get; set; }
    public List<TraitOptionDto> Options { get; set; } = new();
    public int ObservationCount { get; set; }
    public TraitTargetDto Target { get; set; } = new();

    // AI suggestions (step 9). Never part of the offline bundle.
    public bool AiSuggest { get; set; }
    public bool AiLessReliable { get; set; }
    public string? AiHowToJudge { get; set; }
}

// Project, id and created-at are not bindable: the route gives the project.
public class CreateTraitRequest
{
    [Required]
    [StringLength(100)]
    public string Name { get; set; } = null!;

    // number | scale | category | boolean | text. Never changes afterwards.
    [Required]
    [StringLength(20)]
    public string Type { get; set; } = null!;

    [StringLength(20)]
    public string? Unit { get; set; }

    public decimal? Min { get; set; }
    public decimal? Max { get; set; }

    // higher | lower | none; for number, scale and boolean traits.
    [StringLength(20)]
    public string? Direction { get; set; }

    // Default: after the last trait.
    public int? DisplayOrder { get; set; }

    // Scale (at least 2, low to high) and category (at least 1) traits only.
    [MaxLength(30)]
    public List<string>? Options { get; set; }

    // Let the AI suggest this trait from photos: scale, category and boolean traits only (400 ai_trait_type
    // otherwise).
    public bool AiSuggest { get; set; }

    // A hint that the AI judges this trait less well (leaf or whole-plant traits). Independent of AiSuggest.
    public bool AiLessReliable { get; set; }

    // "How to judge this from a photo": plain text, at most 300 characters.
    [StringLength(300)]
    public string? AiHowToJudge { get; set; }

    // One hint per option, in the same order as Options (same length when sent), each at most 300 characters.
    [MaxLength(30)]
    public List<string?>? AiOptionNotes { get; set; }
}

public class TraitOptionRequest
{
    // An existing option of this trait (relabel and reposition), or absent for a new one.
    public int? Id { get; set; }

    [Required]
    [StringLength(100)]
    public string Label { get; set; } = null!;

    // The hint for the AI. Null keeps the option's current hint (and a new option has none); an empty string
    // clears it. At most 300 characters of plain text.
    [StringLength(300)]
    public string? AiNote { get; set; }
}

// The type cannot be changed. Options: null leaves them as they are; a list is
// the new full list in order (an id keeps the option, no id adds one, an
// existing option left out is removed unless an observation uses it).
public class UpdateTraitRequest
{
    [Required]
    [StringLength(100)]
    public string Name { get; set; } = null!;

    [StringLength(20)]
    public string? Unit { get; set; }

    public decimal? Min { get; set; }
    public decimal? Max { get; set; }

    [StringLength(20)]
    public string? Direction { get; set; }

    // Null keeps the current order.
    public int? DisplayOrder { get; set; }

    // Null keeps the current state.
    public bool? Archived { get; set; }

    [MaxLength(30)]
    public List<TraitOptionRequest>? Options { get; set; }

    // Null keeps the current setting. Turning it off keeps the AI values already stored.
    public bool? AiSuggest { get; set; }

    // Null keeps the current setting.
    public bool? AiLessReliable { get; set; }

    // Null keeps the current text; an empty string clears it.
    [StringLength(300)]
    public string? AiHowToJudge { get; set; }
}

public class DeleteTraitResponse
{
    public int ObservationsDeleted { get; set; }
}

// What the breeder wants from a trait when ranking plants (step 4). One set
// per trait, so per project. Weight 0 = the trait does not count; the cut
// fields are hard limits and work whatever the weight is.
public class TraitTargetDto
{
    public int Weight { get; set; }

    // Category: the wanted value (full marks; any other option 0).
    public int? DesiredOptionId { get; set; }

    // Number: a plant below CutMin or above CutMax is cut.
    public decimal? CutMin { get; set; }
    public decimal? CutMax { get; set; }

    // Scale: cut a plant WORSE than this level, following the trait's
    // direction (higher: lower position is cut; lower: higher position is
    // cut); it does nothing while the direction is unset or none.
    // Category: the plant must have exactly this option.
    public int? CutOptionId { get; set; }

    // Boolean: the answer a plant must have.
    public bool? CutBool { get; set; }

    public DateTime? UpdatedAt { get; set; }
}

// A full replace of the trait's targets: a field left out is cleared. Which
// fields fit which trait type is checked in TraitValueRules.ValidateTarget.
// The scale cut is accepted whatever the trait's direction is now.
public class TraitTargetRequest
{
    [Range(0, 5)]
    public int Weight { get; set; }

    public int? DesiredOptionId { get; set; }
    public decimal? CutMin { get; set; }
    public decimal? CutMax { get; set; }
    public int? CutOptionId { get; set; }
    public bool? CutBool { get; set; }
}
