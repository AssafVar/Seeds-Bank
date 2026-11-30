namespace SeedsBank.Server.DTOs;

// GET /api/users/{userId}/fields: the season board. One row per top-level
// field (paged), each with its sub-fields, plus the fields that need a look.
public class FieldBoardDto
{
    public List<BoardFieldDto> Items { get; set; } = new();

    // Top-level fields in scope (every page).
    public int TotalCount { get; set; }
    public int Page { get; set; }
    public int PageSize { get; set; }
    public int TotalPages => PageSize > 0 ? (int)Math.Ceiling(TotalCount / (double)PageSize) : 0;

    // Projects in scope that have at least one field.
    public int ProjectCount { get; set; }

    // Planted fields (sub-fields and standalone fields) that need a look,
    // across every page: the count, and the first MaxAttention of them,
    // most urgent first.
    public int AttentionCount { get; set; }
    public List<BoardAttentionDto> Attention { get; set; } = new();
}

public class BoardFieldDto
{
    public int Id { get; set; }
    public string Name { get; set; } = null!;
    public string ProjectId { get; set; } = null!;
    public string ProjectName { get; set; } = null!;
    public int? ParentFieldId { get; set; }

    // A boundary with no planting data of its own; only its sub-fields are sown.
    public bool IsContainer { get; set; }

    // planning | sown | growing | harvested ("planning" when unset).
    public string Status { get; set; } = "planning";
    public string? Variety { get; set; }

    // Calendar dates.
    public DateTime? SowingDate { get; set; }
    public DateTime? HarvestDate { get; set; }

    // Square metres.
    public double Area { get; set; }

    // Codes, most urgent first: harvest-overdue | harvest-soon | no-sowing-date | no-variety.
    public List<string> Attention { get; set; } = new();

    // Direct sub-fields, oldest first. Always empty on a sub-field.
    public List<BoardFieldDto> SubFields { get; set; } = new();
}

public class BoardAttentionDto
{
    public int FieldId { get; set; }
    public string FieldName { get; set; } = null!;

    // The top-level field whose page shows this one (itself when it has no parent).
    public int TopFieldId { get; set; }
    public string TopFieldName { get; set; } = null!;
    public string ProjectId { get; set; } = null!;
    public string ProjectName { get; set; } = null!;
    public DateTime? HarvestDate { get; set; }
    public List<string> Codes { get; set; } = new();
}

// GET /api/users/{userId}/work-logs: the latest work across fields. Worker
// name and hours only; never a rate or a cost.
public class RecentWorkLogDto
{
    public int Id { get; set; }
    public DateTime WorkDate { get; set; }
    public double HoursWorked { get; set; }
    public string WorkerName { get; set; } = null!;
    public string? Note { get; set; }
    public int FieldId { get; set; }
    public string FieldName { get; set; } = null!;
    public int TopFieldId { get; set; }
    public string TopFieldName { get; set; } = null!;
    public string ProjectId { get; set; } = null!;
    public string ProjectName { get; set; } = null!;
}
