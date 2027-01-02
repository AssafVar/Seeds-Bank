using System.Text.Json.Serialization;

namespace SeedsBank.Server.DTOs;

// GET /api/home/{userId}: one cross-project summary for the breeder's home.
public class HomeSummaryDto
{
    public int ProjectCount { get; set; }
    public int PlantCount { get; set; }

    // At most 12, most recently touched first.
    public List<HomeProjectDto> Projects { get; set; } = new();

    // At most 10, newest first.
    public List<HomeActivityDto> RecentActivity { get; set; } = new();

    // Population AI runs that wait for the breeder or have ended: the newest run of each population only.
    public List<HomeAiRunDto> AiRuns { get; set; } = new();

    // Reserved for later ("needs observation", "ready to rank"); not built.
    public object? Work { get; set; }
}

public class HomeAiRunDto
{
    public Guid RunId { get; set; }
    // awaiting_approval | done | done_with_errors | failed
    public string Status { get; set; } = null!;
    public string ProjectId { get; set; } = null!;
    public string ProjectName { get; set; } = null!;
    public int PopulationId { get; set; }
    public string LineName { get; set; } = null!;
    // P | F | S
    public string? Kind { get; set; }
    public int? Generation { get; set; }
    public string? Season { get; set; }
    public short? Year { get; set; }

    // Plants: in the run, scored (or already confirmed), and not checked because of a failure.
    public int Total { get; set; }
    public int Scored { get; set; }
    public int Failed { get; set; }

    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime FinishedAt { get; set; }
}

public class HomeProjectDto
{
    public string ProjectId { get; set; } = null!;
    public string ProjectName { get; set; } = null!;
    public string PlantType { get; set; } = null!;
    public int PlantCount { get; set; }
    public int LineCount { get; set; }
    public int PopulationCount { get; set; }

    // UTC.
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime UpdatedAt { get; set; }
}

public class HomeActivityDto
{
    // plant | population | fieldLog
    public string Type { get; set; } = null!;
    [JsonConverter(typeof(UtcDateTimeConverter))]
    public DateTime At { get; set; }
    public string ProjectId { get; set; } = null!;
    public string ProjectName { get; set; } = null!;

    // plant
    public string? Tag { get; set; }
    public string? LineName { get; set; }

    // plant and population: P | F | S
    public string? Kind { get; set; }
    public int? Generation { get; set; }

    // population
    public string? Season { get; set; }
    public short? Year { get; set; }

    // fieldLog: field name, date and hours only; never a worker or a rate.
    public int? FieldId { get; set; }
    public string? FieldName { get; set; }
    public double? HoursWorked { get; set; }
}
