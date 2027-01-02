using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services;

public class HomeService : IHomeService
{
    public const int MaxProjects = 12;
    public const int MaxActivity = 10;
    public const int MaxAiRuns = 20;
    // A result nobody opened leaves Home after this long. A run waiting for approval stays until it is answered.
    public static readonly TimeSpan AiResultKeep = TimeSpan.FromDays(30);

    private static readonly string[] PopulationRunKinds = [AiRunKinds.Propose, AiRunKinds.Score];

    private readonly AppDbContext _db;

    public HomeService(AppDbContext db)
    {
        _db = db;
    }

    // Eight queries, whatever the number of projects. Every one is scoped
    // through the user's own projects.
    public async Task<HomeSummaryDto> GetSummaryAsync(string userId)
    {
        var mine = _db.Projects.AsNoTracking().Where(p => p.UserId == userId);

        // 1. The rows shown, with the total count riding along (an uncorrelated
        // scalar subquery), so it costs no extra round trip.
        var rows = await mine
            .OrderByDescending(p => p.LastUpdate).ThenByDescending(p => p.StartDate).ThenBy(p => p.ProjectId)
            .Take(MaxProjects)
            .Select(p => new
            {
                Total = mine.Count(),
                Project = new HomeProjectDto
                {
                    ProjectId = p.ProjectId,
                    ProjectName = p.ProjectName,
                    PlantType = p.PlantType,
                    UpdatedAt = p.LastUpdate,
                },
            })
            .ToListAsync();
        var projects = rows.Select(r => r.Project).ToList();
        var projectCount = rows.Count == 0 ? 0 : rows[0].Total;

        var summary = new HomeSummaryDto { ProjectCount = projectCount, Projects = projects };
        if (projectCount == 0) return summary;

        var shownIds = projects.Select(p => p.ProjectId).ToList();

        // 2. Plants per project, for every project (the total needs them all).
        var plantCounts = await _db.ProjectItems.AsNoTracking()
            .Where(i => mine.Any(p => p.ProjectId == i.ProjectId))
            .GroupBy(i => i.ProjectId)
            .Select(g => new { ProjectId = g.Key, Count = g.Count() })
            .ToListAsync();
        summary.PlantCount = plantCounts.Sum(c => c.Count);
        var plantsBy = plantCounts.ToDictionary(c => c.ProjectId, c => c.Count);

        // 3. Lines that count: not the Founders line, or a Founders line that has plants.
        var lineCounts = await _db.Lines.AsNoTracking()
            .Where(l => shownIds.Contains(l.ProjectId))
            .Where(l => !l.IsFounders || _db.ProjectItems.Any(i => i.Population.LineId == l.Id && i.ProjectId == l.ProjectId))
            .GroupBy(l => l.ProjectId)
            .Select(g => new { ProjectId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(c => c.ProjectId, c => c.Count);

        // 4. Populations.
        var populationCounts = await _db.Populations.AsNoTracking()
            .Where(p => shownIds.Contains(p.ProjectId))
            .GroupBy(p => p.ProjectId)
            .Select(g => new { ProjectId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(c => c.ProjectId, c => c.Count);

        foreach (var p in projects)
        {
            p.PlantCount = plantsBy.GetValueOrDefault(p.ProjectId);
            p.LineCount = lineCounts.GetValueOrDefault(p.ProjectId);
            p.PopulationCount = populationCounts.GetValueOrDefault(p.ProjectId);
        }

        // 5. Latest plants.
        var plants = await _db.ProjectItems.AsNoTracking()
            .Where(i => mine.Any(p => p.ProjectId == i.ProjectId)
                && i.Population.ProjectId == i.ProjectId && i.Population.Line.ProjectId == i.ProjectId)
            .OrderByDescending(i => i.CreatedAt).ThenByDescending(i => i.Tag).ThenByDescending(i => i.PlantId)
            .Take(MaxActivity)
            .Select(i => new HomeActivityDto
            {
                Type = "plant",
                At = i.CreatedAt,
                ProjectId = i.ProjectId,
                ProjectName = mine.Where(p => p.ProjectId == i.ProjectId).Select(p => p.ProjectName).First(),
                Tag = i.Tag,
                LineName = i.Population.Line.Name,
                Kind = i.Population.Kind == null ? null : i.Population.Kind.ToString(),
                Generation = i.Population.Generation,
            })
            .ToListAsync();

        // 6. Latest populations.
        var populations = await _db.Populations.AsNoTracking()
            .Where(x => mine.Any(p => p.ProjectId == x.ProjectId) && x.Line.ProjectId == x.ProjectId)
            .OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id)
            .Take(MaxActivity)
            .Select(x => new HomeActivityDto
            {
                Type = "population",
                At = x.CreatedAt,
                ProjectId = x.ProjectId,
                ProjectName = mine.Where(p => p.ProjectId == x.ProjectId).Select(p => p.ProjectName).First(),
                LineName = x.Line.Name,
                Kind = x.Kind == null ? null : x.Kind.ToString(),
                Generation = x.Generation,
                Season = x.Season,
                Year = x.Year,
            })
            .ToListAsync();

        // 7. Latest field logs: field name, date and hours; no worker, no rate.
        var logs = await _db.FieldWorkLogs.AsNoTracking()
            .Where(l => mine.Any(p => p.ProjectId == l.Field.ProjectId))
            .OrderByDescending(l => l.WorkDate).ThenByDescending(l => l.CreatedAt).ThenByDescending(l => l.Id)
            .Take(MaxActivity)
            .Select(l => new HomeActivityDto
            {
                Type = "fieldLog",
                At = l.WorkDate,
                ProjectId = l.Field.ProjectId,
                ProjectName = mine.Where(p => p.ProjectId == l.Field.ProjectId).Select(p => p.ProjectName).First(),
                FieldId = l.FieldId,
                FieldName = l.Field.Name,
                HoursWorked = l.HoursWorked,
            })
            .ToListAsync();

        summary.RecentActivity = plants.Concat(populations).Concat(logs)
            .OrderByDescending(a => a.At)
            // Plants saved in one batch share a timestamp; list them by tag, newest tag first.
            .ThenByDescending(a => a.Tag, StringComparer.Ordinal)
            .Take(MaxActivity)
            .ToList();

        // 8. AI runs to look at.
        summary.AiRuns = await AiRunsAsync(userId, mine);
        return summary;
    }

    // Runs this user started in a project they own (both, R-C5-1). Only the newest run of a population counts: a run
    // that was replaced or is going again does not show. Stopped runs never show.
    private async Task<List<HomeAiRunDto>> AiRunsAsync(string userId, IQueryable<Project> mine)
    {
        var cutoff = DateTime.UtcNow - AiResultKeep;
        return await (
            from r in _db.AiRuns.AsNoTracking()
            join p in mine on r.ProjectId equals p.ProjectId
            join x in _db.Populations.AsNoTracking() on new { r.ProjectId, Id = r.PopulationId } equals new { x.ProjectId, Id = (int?)x.Id }
            where r.UserId == userId && PopulationRunKinds.Contains(r.Kind) && r.FinishedAt != null
                && (r.Status == AiRunStatuses.AwaitingApproval
                    || ((r.Status == AiRunStatuses.Done || r.Status == AiRunStatuses.DoneWithErrors || r.Status == AiRunStatuses.Failed)
                        && r.FinishedAt >= cutoff))
                && !_db.AiRuns.Any(n => n.ProjectId == r.ProjectId && n.PopulationId == r.PopulationId
                    && PopulationRunKinds.Contains(n.Kind) && n.QueuedAt > r.QueuedAt)
            orderby r.Status == AiRunStatuses.AwaitingApproval descending, r.FinishedAt descending
            select new HomeAiRunDto
            {
                RunId = r.Id,
                Status = r.Status,
                ProjectId = r.ProjectId,
                ProjectName = p.ProjectName,
                PopulationId = x.Id,
                LineName = x.Line.Name,
                Kind = x.Kind == null ? null : x.Kind.ToString(),
                Generation = x.Generation,
                Season = x.Season,
                Year = x.Year,
                Total = r.TotalItems,
                Scored = r.DoneItems + r.SkippedItems,
                Failed = r.FailedItems,
                FinishedAt = r.FinishedAt!.Value,
            }).Take(MaxAiRuns).ToListAsync();
    }
}
