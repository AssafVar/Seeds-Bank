namespace SeedsBank.Server.DTOs;

// Step 9, S5: the AI groups of one population. Built only from what the breeder can already see. A summary never
// carries the AI's confidence or reason; only the member list (owner only) does, and only on a value that is not
// confirmed yet.

public class GroupTraitOptionDto
{
    public int Id { get; set; }
    public string Label { get; set; } = null!;
}

// A trait the groups can be made by. Options are empty for a boolean (its values are Yes and No, value 1 and 0).
public class GroupTraitDto
{
    public int Id { get; set; }
    public string Name { get; set; } = null!;

    // scale | category | boolean
    public string Type { get; set; } = null!;

    // The trait comes from leaf or whole-plant photos, which the AI judges less well.
    public bool LessReliable { get; set; }

    // True for the traits the groups were made by in this answer.
    public bool Selected { get; set; }

    public List<GroupTraitOptionDto> Options { get; set; } = new();
}

public class GroupValueDto
{
    public int TraitId { get; set; }

    // The option id, or 1 (Yes) / 0 (No) for a boolean trait.
    public int Value { get; set; }
    public string Label { get; set; } = null!;
}

public class GroupDecisionCountsDto
{
    public int Keep { get; set; }
    public int Maybe { get; set; }
    public int Discard { get; set; }
    public int Undecided { get; set; }
}

public class GroupDto
{
    // "traitId:value" pairs in the order of the traits, joined by commas (for example "4:12,5:1"), or "other" for the
    // merged smallest groups. Send it back unchanged as the key of the member list.
    public string Key { get; set; } = null!;

    // One entry per chosen trait, in the same order. Empty for "other".
    public List<GroupValueDto> Values { get; set; } = new();

    public bool IsOther { get; set; }
    public int PlantCount { get; set; }

    // Plants whose every value in the key is confirmed by the breeder.
    public int ConfirmedCount { get; set; }

    // Up to 8: the newest photo of the first plants of the group (in tag order) that have one.
    public List<Guid> PreviewPhotoIds { get; set; } = new();
    public GroupDecisionCountsDto DecisionCounts { get; set; } = new();
}

public class GroupMissingDto
{
    public int TraitId { get; set; }
    public int PlantCount { get; set; }
}

// The plants missing a value for at least one chosen trait (no row, or the AI could not tell).
public class UnsureGroupDto
{
    public string Key { get; set; } = "unsure";
    public int PlantCount { get; set; }
    public List<Guid> PreviewPhotoIds { get; set; } = new();
    public GroupDecisionCountsDto DecisionCounts { get; set; } = new();

    // How many plants lack each chosen trait (a plant lacking two counts in both).
    public List<GroupMissingDto> MissingByTrait { get; set; } = new();
}

// A score run that is still going: its plants have no value yet, so they show in the unsure group for now.
public class GroupScoringDto
{
    public string Status { get; set; } = null!;
    public int Total { get; set; }
    public int Done { get; set; }

    // Plants of the run still waiting (pending, running or held back).
    public int StillScoring { get; set; }
}

public class GroupsDto
{
    public int PopulationId { get; set; }

    // Every trait the groups can be made by (AI traits, not archived), in display order, with Selected set on the chosen ones.
    public List<GroupTraitDto> Traits { get; set; } = new();

    // The chosen traits, in the order the group keys follow.
    public List<int> TraitIds { get; set; } = new();

    // Biggest first. At most 200; when there are more, the smallest are merged into one group with IsOther.
    public List<GroupDto> Groups { get; set; } = new();
    public bool Truncated { get; set; }
    public UnsureGroupDto Unsure { get; set; } = new();
    public int TotalPlants { get; set; }
    public int WithPhotos { get; set; }

    // Null when no score run is going on for this population.
    public GroupScoringDto? Scoring { get; set; }
}

public class GroupPlantValueDto
{
    public int TraitId { get; set; }

    // Null when the plant has no value for this trait.
    public int? Value { get; set; }
    public string? Label { get; set; }

    // True when the breeder typed, measured or accepted the value; false for a suggestion not checked yet.
    public bool Confirmed { get; set; }

    // The observation behind the value (confirm or reject it with the observation routes). Null when missing.
    public long? ObservationId { get; set; }

    // Only on a value that is not confirmed: the model's own guess and one sentence of why. Plain text.
    public string? AiConfidence { get; set; }
    public string? AiReason { get; set; }
}

public class GroupPlantDto
{
    public string PlantId { get; set; } = null!;
    public string Tag { get; set; } = null!;

    // The newest photo of the plant, or null.
    public Guid? ThumbPhotoId { get; set; }

    // keep | maybe | discard, or null when undecided.
    public string? Decision { get; set; }
    public List<GroupPlantValueDto> Values { get; set; } = new();
}
