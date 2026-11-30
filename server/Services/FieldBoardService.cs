using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services;

// The season board and the latest-work feed, across the caller's projects.
// Every query is scoped through the user's own projects, and a sub-field
// counts only when its parent is in the same project.
public class FieldBoardService : IFieldBoardService
{
    public const int MaxPageSize = 50;
    public const int MaxAttention = 10;
    public const int MaxRecentLogs = 10;
    public const int HarvestSoonDays = 14;

    public const string HarvestOverdue = "harvest-overdue";
    public const string HarvestSoon = "harvest-soon";
    public const string NoSowingDate = "no-sowing-date";
    public const string NoVariety = "no-variety";

    private readonly AppDbContext _db;

    public FieldBoardService(AppDbContext db)
    {
        _db = db;
    }

    // What needs a look on one planted field, most urgent first. A harvested
    // field needs nothing. The SQL filter in GetBoardAsync mirrors this.
    public static List<string> AttentionCodes(string? status, DateTime? sowingDate, DateTime? harvestDate, string? variety, DateTime today)
    {
        var codes = new List<string>();
        if (status == "harvested") return codes;

        if (harvestDate is { } harvest)
        {
            if (harvest.Date < today.Date) codes.Add(HarvestOverdue);
            else if (harvest.Date <= today.Date.AddDays(HarvestSoonDays)) codes.Add(HarvestSoon);
        }
        if (status is "sown" or "growing")
        {
            if (sowingDate is null) codes.Add(NoSowingDate);
            if (string.IsNullOrWhiteSpace(variety)) codes.Add(NoVariety);
        }
        return codes;
    }

    private IQueryable<Project> Projects(string userId, string? projectId) =>
        _db.Projects.AsNoTracking().Where(p => p.UserId == userId && (projectId == null || p.ProjectId == projectId));

    public async Task<FieldBoardDto> GetBoardAsync(string userId, string? projectId, int page, int pageSize, DateTime? today = null)
    {
        page = Math.Clamp(page, 1, FieldWorkLogService.MaxPage);
        pageSize = Math.Clamp(pageSize, 1, MaxPageSize);
        // A calendar date, unzoned like the columns it is compared with.
        var day = DateTime.SpecifyKind((today ?? DateTime.UtcNow).Date, DateTimeKind.Unspecified);
        var soonEnd = day.AddDays(HarvestSoonDays + 1);

        var mine = Projects(userId, projectId);
        var board = new FieldBoardDto { Page = page, PageSize = pageSize };

        // 1. Top-level fields, grouped by project (by name), newest field first.
        var topLevel =
            from f in _db.Fields.AsNoTracking()
            join p in mine on f.ProjectId equals p.ProjectId
            where f.ParentFieldId == null
            select new { Field = f, p.ProjectName };

        board.TotalCount = await topLevel.CountAsync();
        if (board.TotalCount == 0) return board;

        board.ProjectCount = await mine.CountAsync(p => _db.Fields.Any(f => f.ProjectId == p.ProjectId && f.ParentFieldId == null));

        var rows = await topLevel
            .OrderBy(r => r.ProjectName).ThenBy(r => r.Field.ProjectId)
            .ThenByDescending(r => r.Field.CreatedAt).ThenByDescending(r => r.Field.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync();

        // 2. Their sub-fields, in the same project as their parent.
        var pageIds = rows.Select(r => r.Field.Id).ToList();
        var subFields = await _db.Fields.AsNoTracking()
            .Where(f => f.ParentFieldId != null && pageIds.Contains(f.ParentFieldId!.Value) && f.Parent!.ProjectId == f.ProjectId)
            .OrderBy(f => f.CreatedAt).ThenBy(f => f.Id)
            .ToListAsync();
        var subsByParent = subFields.ToLookup(f => f.ParentFieldId!.Value);

        board.Items = rows.Select(r =>
        {
            var row = ToRow(r.Field, r.ProjectName, day);
            row.SubFields = subsByParent[r.Field.Id].Select(s => ToRow(s, r.ProjectName, day)).ToList();
            return row;
        }).ToList();

        // 3. Planted fields that need a look, across every page.
        var planted = _db.Fields.AsNoTracking()
            .Where(f => mine.Any(p => p.ProjectId == f.ProjectId))
            .Where(f => (f.ParentFieldId != null && f.Parent!.ProjectId == f.ProjectId)
                || (f.ParentFieldId == null && f.PlantSpacing != null));
        var flagged = planted
            .Where(f => f.Status == null || f.Status != "harvested")
            .Where(f => (f.HarvestDate != null && f.HarvestDate < soonEnd)
                || ((f.Status == "sown" || f.Status == "growing")
                    && (f.SowingDate == null || f.Variety == null || f.Variety.Trim() == "")));

        board.AttentionCount = await flagged.CountAsync();
        if (board.AttentionCount > 0)
        {
            var attention = await flagged
                .OrderBy(f => f.HarvestDate != null && f.HarvestDate < day ? 0 : f.HarvestDate != null && f.HarvestDate < soonEnd ? 1 : 2)
                .ThenBy(f => f.HarvestDate).ThenBy(f => f.Id)
                .Take(MaxAttention)
                .Select(f => new
                {
                    f.Id,
                    f.Name,
                    f.ParentFieldId,
                    ParentName = f.Parent == null ? null : f.Parent.Name,
                    f.ProjectId,
                    ProjectName = mine.Where(p => p.ProjectId == f.ProjectId).Select(p => p.ProjectName).First(),
                    f.Status,
                    f.SowingDate,
                    f.HarvestDate,
                    f.Variety,
                })
                .ToListAsync();
            board.Attention = attention.Select(a => new BoardAttentionDto
            {
                FieldId = a.Id,
                FieldName = a.Name,
                TopFieldId = a.ParentFieldId ?? a.Id,
                TopFieldName = a.ParentName ?? a.Name,
                ProjectId = a.ProjectId,
                ProjectName = a.ProjectName,
                HarvestDate = a.HarvestDate,
                Codes = AttentionCodes(a.Status, a.SowingDate, a.HarvestDate, a.Variety, day),
            }).ToList();
        }
        return board;
    }

    public async Task<List<RecentWorkLogDto>> GetRecentWorkLogsAsync(string userId, string? projectId, int limit)
    {
        limit = Math.Clamp(limit, 1, MaxRecentLogs);
        var mine = Projects(userId, projectId);

        return await _db.FieldWorkLogs.AsNoTracking()
            .Where(l => mine.Any(p => p.ProjectId == l.Field.ProjectId)
                && (l.Field.ParentFieldId == null || l.Field.Parent!.ProjectId == l.Field.ProjectId))
            .OrderByDescending(l => l.WorkDate).ThenByDescending(l => l.CreatedAt).ThenByDescending(l => l.Id)
            .Take(limit)
            .Select(l => new RecentWorkLogDto
            {
                Id = l.Id,
                WorkDate = l.WorkDate,
                HoursWorked = l.HoursWorked,
                WorkerName = l.Worker.Name,
                Note = l.Note,
                FieldId = l.FieldId,
                FieldName = l.Field.Name,
                TopFieldId = l.Field.ParentFieldId ?? l.FieldId,
                TopFieldName = l.Field.Parent == null ? l.Field.Name : l.Field.Parent.Name,
                ProjectId = l.Field.ProjectId,
                ProjectName = mine.Where(p => p.ProjectId == l.Field.ProjectId).Select(p => p.ProjectName).First(),
            })
            .ToListAsync();
    }

    // One unreadable outline shows as area 0 instead of failing the whole board.
    private static double AreaOf(string? verticesJson)
    {
        if (string.IsNullOrEmpty(verticesJson)) return 0;
        try
        {
            return PolygonMath.Area(JsonSerializer.Deserialize<List<VertexDto>>(verticesJson) ?? new List<VertexDto>());
        }
        catch (JsonException)
        {
            return 0;
        }
    }

    private static BoardFieldDto ToRow(Field f, string projectName, DateTime today)
    {
        var isContainer = f.ParentFieldId == null && f.PlantSpacing == null;
        return new BoardFieldDto
        {
            Id = f.Id,
            Name = f.Name,
            ProjectId = f.ProjectId,
            ProjectName = projectName,
            ParentFieldId = f.ParentFieldId,
            IsContainer = isContainer,
            Status = string.IsNullOrEmpty(f.Status) ? "planning" : f.Status,
            Variety = f.Variety,
            SowingDate = f.SowingDate,
            HarvestDate = f.HarvestDate,
            Area = AreaOf(f.VerticesJson),
            Attention = isContainer ? new List<string>() : AttentionCodes(f.Status, f.SowingDate, f.HarvestDate, f.Variety, today),
        };
    }
}
