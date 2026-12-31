using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Ai;

// What the run service, the consent service and the worker share about the queue. Nothing here saves: the caller
// does, so a change lands in the same SaveChanges as the rest of its write.
public static class AiRunQueue
{
    // Where a done plant is counted: the user's own score and plant runs, by the time the item finished (UTC day).
    // Counting items by time, not runs, means cancelling and restarting never resets the cap.
    public static DateTime DayStart(DateTime now) => new(now.Year, now.Month, now.Day, 0, 0, 0, DateTimeKind.Utc);

    // One row per call that reached the model or was abandoned in flight. Added to the context; the caller saves.
    public static void RecordCall(AppDbContext db, string userId, DateTime now, string outcome) =>
        db.AiUsageEvents.Add(new AiUsageEvent { UserId = userId, At = now, Outcome = outcome });

    public static DateTime NextReset(DateTime now) => DayStart(now).AddDays(1);

    public static async Task<AiUsageToday> UsageTodayAsync(AppDbContext db, string userId, DateTime now, CancellationToken ct)
    {
        var from = DayStart(now);
        // Both numbers come from the append-only record that retry, cancel, restart and deleting a run, plant or
        // project never touch. The visible cap is the calls that got an answer ("ok"); the failure budget is every
        // call, so Failed means the calls that did not.
        var rows = await db.AiUsageEvents.AsNoTracking()
            .Where(u => u.UserId == userId && u.At >= from)
            .GroupBy(u => u.Outcome == AiUsageOutcomes.Ok)
            .Select(g => new { Ok = g.Key, Count = g.Count() })
            .ToListAsync(ct);
        var done = rows.FirstOrDefault(r => r.Ok)?.Count ?? 0;
        var failed = rows.FirstOrDefault(r => !r.Ok)?.Count ?? 0;
        return new AiUsageToday(done, failed);
    }

    // Marks every active run of the user cancelled and their waiting or running items cancelled (done items stay).
    // A running item's result is then discarded by the worker at write time. Returns how many runs were cancelled.
    public static async Task<int> CancelActiveRunsAsync(AppDbContext db, string userId, string errorCode, DateTime now, CancellationToken ct)
    {
        var runs = await db.AiRuns.Where(r => r.UserId == userId && AiRunStatuses.Active.Contains(r.Status)).ToListAsync(ct);
        var ids = runs.Select(r => r.Id).ToList();
        if (runs.Count > 0)
        {
            var items = await db.AiRunItems
                .Where(i => ids.Contains(i.RunId) && (i.Status == AiItemStatuses.Pending || i.Status == AiItemStatuses.Running))
                .ToListAsync(ct);
            foreach (var item in items)
            {
                item.Status = AiItemStatuses.Cancelled;
                item.LeaseUntil = null;
                item.FinishedAt = now;
            }
            foreach (var run in runs)
            {
                run.Status = AiRunStatuses.Cancelled;
                run.CancelRequested = true;
                run.ErrorCode = errorCode;
                run.PausedUntil = null;
                run.FinishedAt = now;
            }
        }

        // Drafts waiting for approval are gone too (the draft is AI text about the user's plants), and nothing the model
        // said about a plant stays on any proposal run of this user, failed ones included.
        var drafts = await db.AiRuns.Where(r => r.UserId == userId && r.Kind == AiRunKinds.Propose && r.Status == AiRunStatuses.AwaitingApproval).ToListAsync(ct);
        foreach (var run in drafts)
        {
            run.Status = AiRunStatuses.Cancelled;
            run.CancelRequested = true;
            run.ErrorCode = errorCode;
            run.ProposalJson = null;
            run.FinishedAt = now;
        }
        var proposalRunIds = await db.AiRuns.Where(r => r.UserId == userId && r.Kind == AiRunKinds.Propose).Select(r => r.Id).ToListAsync(ct);
        await ClearDescriptionsAsync(db, proposalRunIds, ct);
        return runs.Count + drafts.Count;
    }

    // Deletes what a proposal run's items keep of the model's descriptions. Saved by the caller.
    public static async Task ClearDescriptionsAsync(AppDbContext db, IReadOnlyCollection<Guid> runIds, CancellationToken ct)
    {
        var rows = await db.AiRunItems.Where(i => runIds.Contains(i.RunId) && i.Description != null).ToListAsync(ct);
        foreach (var item in rows) item.Description = null;
    }

    // Sets the progress counters from the items (one grouped query) and returns how many are still open.
    public static async Task<int> RecountAsync(AppDbContext db, AiRun run, CancellationToken ct)
    {
        var counts = await db.AiRunItems.AsNoTracking().Where(i => i.RunId == run.Id)
            .GroupBy(i => i.Status).Select(g => new { Status = g.Key, Count = g.Count() }).ToListAsync(ct);
        int Of(string status) => counts.FirstOrDefault(c => c.Status == status)?.Count ?? 0;

        run.DoneItems = Of(AiItemStatuses.Done);
        run.FailedItems = Of(AiItemStatuses.Failed);
        run.SkippedItems = Of(AiItemStatuses.NoPhotos) + Of(AiItemStatuses.SkippedConfirmed);
        return Of(AiItemStatuses.Pending) + Of(AiItemStatuses.Running);
    }
}

public readonly record struct AiUsageToday(int Done, int Failed)
{
    // Two budgets: plants done (the cap the breeder sees), and done + failed (so crafted photos that make the model
    // time out are not free).
    public bool CapReached(int dailyLimit) => Done >= dailyLimit || Done + Failed >= dailyLimit * 2L;
}
