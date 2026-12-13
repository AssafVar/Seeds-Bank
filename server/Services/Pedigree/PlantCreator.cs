using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Seeds;

namespace SeedsBank.Server.Services.Pedigree;

// Some plants with the same parents (a create request is one segment, a
// sowing has one per lot). SowingItemId, when set, is written on every plant
// of the segment (and never changed afterwards).
internal sealed record PlantSegment(ParentInfo? Mother, ParentInfo? Father, int Count, long? SowingItemId = null);

internal sealed record CreatedPlants(Line Line, Population Population, List<ProjectItem> Plants);

// Writes the plants of one plan: materialises the line and population, reserves
// the tag numbers on the line's counter and saves. Shared by create and sowing.
internal sealed class PlantCreator
{
    private readonly AppDbContext _db;
    private readonly PlacementPlanner _planner;

    public PlantCreator(AppDbContext db, PlacementPlanner planner)
    {
        _db = db;
        _planner = planner;
    }

    // callerOwnsTransaction: the caller already began (and will commit or roll
    // back) the transaction, so this neither begins nor commits one.
    public async Task<CreatedPlants> CreateAsync(
        string projectId, Plan plan, IReadOnlyList<PlantSegment> segments, string? customTag, bool callerOwnsTransaction)
    {
        var placement = plan.Placement;
        var total = segments.Sum(s => s.Count);

        var (line, population) = _planner.Materialize(projectId, plan,
            plan.Line is null ? await _planner.TakenCodesAsync(projectId) : Array.Empty<string>());

        var taken = await _planner.TakenTagsAsync(projectId, line.Code);

        // Generated tags on an existing line: reserve the whole number
        // range with one atomic UPDATE inside the transaction. Concurrent
        // creates then queue on the line's row lock instead of failing an
        // optimistic check. (The in-memory provider has neither
        // transactions nor ExecuteUpdate, so tests take the tracked
        // fallback below.)
        var atomic = _db.Database.IsRelational() && plan.Line is not null && customTag is null;
        await using var transaction = atomic && !callerOwnsTransaction ? await _db.Database.BeginTransactionAsync() : null;
        // The global lock order starts at the project row (this save touches it anyway):
        // taking it before the counter keeps a create and a sowing from waiting on each other.
        // (A photo upload takes the account's advisory lock right after the project row; see SeedQueries.)
        if (transaction is not null) await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
        int seq;
        if (atomic)
        {
            var lineId = plan.Line!.Id;
            var count = total;
            await _db.Lines.Where(l => l.ProjectId == projectId && l.Id == lineId)
                .ExecuteUpdateAsync(u => u.SetProperty(l => l.NextSeq, l => l.NextSeq + count));
            var after = await _db.Lines.AsNoTracking()
                .Where(l => l.ProjectId == projectId && l.Id == lineId)
                .Select(l => l.NextSeq).SingleAsync();
            seq = after - count;
        }
        else
        {
            seq = line.NextSeq;
        }
        var reservedEnd = seq + total;
        var now = DateTime.UtcNow;
        var created = new List<ProjectItem>(total);
        foreach (var segment in segments)
        {
            for (var n = 0; n < segment.Count; n++)
            {
                string tag;
                if (customTag is not null)
                {
                    tag = customTag;
                }
                else
                {
                    var next = TagFormatter.NextFree(line.Code, line.IsFounders, placement.Kind, placement.Generation, seq, taken.Contains);
                    tag = next.Tag;
                    seq = next.Seq + 1;
                    taken.Add(tag);
                }

                created.Add(new ProjectItem
                {
                    PlantId = Guid.NewGuid().ToString("N"),
                    ProjectId = projectId,
                    Tag = tag,
                    Population = population,
                    MotherPlantId = segment.Mother?.PlantId,
                    FatherPlantId = segment.Father?.PlantId,
                    SowingItemId = segment.SowingItemId,
                    RowVersion = 1,
                    CreatedAt = now,
                });
            }
        }

        if (customTag is null && !atomic) line.NextSeq = seq;
        _db.ProjectItems.AddRange(created);
        await ServiceWrites.TouchProjectAsync(_db, projectId, now);
        await _db.SaveChangesAsync();

        if (atomic)
        {
            // Skipped numbers (custom tags that look generated) used more
            // than the reserved range: move the counter past them.
            if (seq > reservedEnd)
            {
                var lineId = line.Id;
                var end = seq;
                await _db.Lines.Where(l => l.ProjectId == projectId && l.Id == lineId && l.NextSeq < end)
                    .ExecuteUpdateAsync(u => u.SetProperty(l => l.NextSeq, end));
            }
            if (transaction is not null) await transaction.CommitAsync();
        }

        return new CreatedPlants(line, population, created);
    }
}
