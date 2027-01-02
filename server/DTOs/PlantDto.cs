using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

public class PlantDto
{
    public string PlantId { get; set; } = null!;
    public string Tag { get; set; } = null!;
    public string ProjectId { get; set; } = null!;
    public int LineId { get; set; }
    public int PopulationId { get; set; }
    public string? Kind { get; set; }
    public int Generation { get; set; }
    public string Label { get; set; } = null!;
    public ParentRefDto? Mother { get; set; }
    public ParentRefDto? Father { get; set; }
    public bool IsSelf { get; set; }
    public int ChildCount { get; set; }
    // How many photos the plant has, and the cover: the first one added (null with no photos).
    public int PhotoCount { get; set; }
    public Guid? CoverPhotoId { get; set; }
    // The newest value of each non-archived trait that has an observation.
    public List<LatestValueDto> Traits { get; set; } = new();
    // How many AI suggestions wait for the breeder's decision: traits (not archived, AI on) with an unconfirmed AI
    // value. Only a number: the suggested values themselves are never in Traits.
    public int PendingSuggestions { get; set; }
    public int Version { get; set; }
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime CreatedAt { get; set; }
}

// A parent as shown on a plant. Removed: the parent was deleted; PlantId is
// null and Tag is the tag it had.
public class ParentRefDto
{
    public string? PlantId { get; set; }
    public string Tag { get; set; } = null!;
    public bool Removed { get; set; }
}
