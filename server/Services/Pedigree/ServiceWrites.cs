using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Services.Pedigree;

// Runs one write unit. Every failure leaves nothing half-tracked in the
// context (a validation error thrown after an entity was added must not be
// saved by a later SaveChanges), and a database failure (a lost race on a
// tag counter or a unique index, a stale version) becomes the caller's
// fixed-text 409: exception text and SQL never leave the server.
internal static class ServiceWrites
{
    public static async Task<T> RunAsync<T>(
        AppDbContext db, int attempts, Func<PedigreeException> onExhausted, Func<Task<T>> body)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await body();
            }
            catch (Exception ex) when (IsDatabaseFailure(ex)) // includes concurrency, lock wait timeout, deadlock
            {
                db.ChangeTracker.Clear();
                if (attempt >= attempts) throw onExhausted();

                // Jittered backoff so writers that collided do not collide
                // again; bounded (about 0.7 s over six attempts).
                await Task.Delay(Random.Shared.Next(5, 20 * attempt + 10));
            }
            catch
            {
                db.ChangeTracker.Clear();
                throw;
            }
        }
    }

    // A failed command. A deadlock or serialization failure is "transient" to
    // EF, which then wraps it (SaveChanges) in an InvalidOperationException.
    private static bool IsDatabaseFailure(Exception ex) =>
        ex is DbUpdateException or System.Data.Common.DbException
        || (ex is InvalidOperationException { InnerException: DbUpdateException or System.Data.Common.DbException });

    // A write to a project's content moves its "last update" (the same touch
    // plant writes make). Saved by the caller's SaveChanges.
    public static async Task TouchProjectAsync(AppDbContext db, string projectId, DateTime now)
    {
        var project = await db.Projects.FirstOrDefaultAsync(p => p.ProjectId == projectId);
        if (project is not null) project.LastUpdate = now;
    }

    public static PedigreeException WriteConflict() =>
        PedigreeException.Conflict(null, PedigreeCodes.WriteConflict,
            "That could not be saved because of a simultaneous change. Try again.");

    public static PedigreeException VersionConflict() => VersionConflict("plant");

    public static PedigreeException VersionConflict(string record) =>
        PedigreeException.Conflict(null, PedigreeCodes.VersionConflict,
            $"This {record} was changed elsewhere. Reload to see the latest.");
}

// "Spring 2026 · North field", "No field yet", "Unspecified season".
public static class PopulationNames
{
    public static string Name(string? season, int? year, string? fieldName)
    {
        var when = season is null && year is null
            ? "Unspecified season"
            : string.Join(' ', new[] { season, year?.ToString() }.Where(x => !string.IsNullOrEmpty(x)));
        return $"{when} · {fieldName ?? "No field yet"}";
    }
}

// Loads the project's lines in the shape the pure rules want.
internal static class LineInfoLoader
{
    // One query: what placement needs when no line is chosen (a line's name,
    // founders flag, successor and the line it was forked from). HasPlants and
    // HasOrigin only matter for an explicit line choice and are not loaded.
    public static async Task<Dictionary<int, LineInfo>> LoadForPlacementAsync(AppDbContext db, string projectId)
    {
        var rows = await (from l in db.Lines.AsNoTracking()
                          where l.ProjectId == projectId
                          from o in db.LineOrigins.Where(o => o.LineId == l.Id && o.Role == Models.LineOrigin.RoleForkedFrom && o.SourceLineId != null).DefaultIfEmpty()
                          select new { l.Id, l.Name, l.IsFounders, l.SuccessorLineId, Forked = (int?)o.SourceLineId })
            .ToListAsync();
        return rows.GroupBy(r => r.Id).ToDictionary(
            g => g.Key,
            g => new LineInfo(g.Key, g.First().Name, g.First().IsFounders, g.First().SuccessorLineId,
                g.Select(r => r.Forked).FirstOrDefault(f => f is not null), true, true));
    }

    public static async Task<Dictionary<int, LineInfo>> LoadAsync(AppDbContext db, string projectId)
    {
        var lines = await db.Lines.AsNoTracking()
            .Where(l => l.ProjectId == projectId)
            .Select(l => new { l.Id, l.Name, l.IsFounders, l.SuccessorLineId })
            .ToListAsync();

        var origins = await db.LineOrigins.AsNoTracking()
            .Where(o => o.Line.ProjectId == projectId)
            .Select(o => new { o.LineId, o.Role, o.SourceLineId })
            .ToListAsync();

        // EXISTS on the population_id index, not a scan of every plant.
        var linesWithPlants = (await db.Populations.AsNoTracking()
                .Where(p => p.ProjectId == projectId && db.ProjectItems.Any(i => i.PopulationId == p.Id))
                .Select(p => p.LineId)
                .Distinct()
                .ToListAsync())
            .ToHashSet();

        var forkedFrom = origins
            .Where(o => o.Role == Models.LineOrigin.RoleForkedFrom && o.SourceLineId != null)
            .GroupBy(o => o.LineId)
            .ToDictionary(g => g.Key, g => g.First().SourceLineId);
        var withOrigin = origins.Select(o => o.LineId).ToHashSet();

        return lines.ToDictionary(
            l => l.Id,
            l => new LineInfo(l.Id, l.Name, l.IsFounders, l.SuccessorLineId,
                forkedFrom.GetValueOrDefault(l.Id), linesWithPlants.Contains(l.Id), withOrigin.Contains(l.Id)));
    }
}
