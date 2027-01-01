using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Ai;

// Big runs: a population with more plants than the queue has room for is queued in batches. The run covers every
// plant, but only as many are pending as the user's queue (and the site's) has room for; the rest are "held". Each
// worker step moves held plants to pending as room frees up. Nothing here calls the model.
public sealed partial class AiRunProcessor
{
    // Bounds one step's work: users looked at and plants released.
    internal const int MaxReleaseUsersPerStep = 25;
    internal const int MaxReleasedPerStep = 100;

    private async Task ReleaseHeldAsync(CancellationToken ct)
    {
        // The usual case: nothing is held. One indexed existence check (ai_run_items has an index on status, run).
        if (!await _db.AiRunItems.AnyAsync(i => i.Status == AiItemStatuses.Held, ct)) return;

        // One entry per user, the user whose oldest waiting run is oldest first (user id breaks ties), so a user with
        // many runs cannot crowd the others out of the window.
        var owners = await _db.AiRuns.AsNoTracking()
            .Where(r => AiRunStatuses.Active.Contains(r.Status) && !r.CancelRequested
                && _db.AiRunItems.Any(i => i.RunId == r.Id && i.Status == AiItemStatuses.Held))
            .GroupBy(r => r.UserId)
            .Select(g => new { UserId = g.Key, Oldest = g.Min(r => r.QueuedAt) })
            .OrderBy(g => g.Oldest).ThenBy(g => g.UserId)
            .Select(g => g.UserId)
            .Take(MaxReleaseUsersPerStep)
            .ToListAsync(ct);

        var budget = MaxReleasedPerStep;
        foreach (var userId in owners)
        {
            if (budget <= 0) break;
            budget -= await ReleaseForUserAsync(userId, budget, ct);
        }
    }

    // One user, one transaction under the user's advisory lock (the one requests take to add to the queue), so two
    // callers can never both see the same free room. Plants are released run by run in queue order, and inside a run
    // in the order they were added (by plant tag).
    private async Task<int> ReleaseForUserAsync(string userId, int budget, CancellationToken ct)
    {
        await using var tx = _db.Database.IsNpgsql() ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (tx is not null) await AiRunQueue.LockUserAsync(_db, userId, ct);

        var room = Math.Min(
            _options.MaxQueuedPlantsPerUser - await AiRunQueue.QueuedForUserAsync(_db, userId, ct),
            _options.MaxQueuedPlants - await AiRunQueue.QueuedSiteAsync(_db, ct));
        room = Math.Min(room, budget);
        var released = 0;
        if (room > 0)
        {
            var runIds = await _db.AiRuns.AsNoTracking()
                .Where(r => r.UserId == userId && AiRunStatuses.Active.Contains(r.Status) && !r.CancelRequested)
                .OrderBy(r => r.QueuedAt).ThenBy(r => r.Id)
                .Select(r => r.Id).ToListAsync(ct);
            foreach (var runId in runIds)
            {
                if (released >= room) break;
                var held = await _db.AiRunItems
                    .Where(i => i.RunId == runId && i.Status == AiItemStatuses.Held)
                    .OrderBy(i => i.Id)
                    .Take(room - released)
                    .ToListAsync(ct);
                foreach (var item in held) item.Status = AiItemStatuses.Pending;
                released += held.Count;
            }
            if (released > 0) await _db.SaveChangesAsync(ct);
        }
        if (tx is not null) await tx.CommitAsync(ct);
        return released;
    }
}
