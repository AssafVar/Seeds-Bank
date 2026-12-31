using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services.Ai;

public interface IAiRunService
{
    // Queues one plant for the AI. Null when the plant is not in the project. Throws PedigreeException (503
    // ai_unavailable, 403 ai_consent_required, 400 trait errors, 409 no_photos / run_active, 429 queue_full); a
    // refusal makes no row and reads no photo.
    Task<AiRunDto?> StartPlantRunAsync(string userId, string projectId, string plantId, IReadOnlyList<int>? traitIds, CancellationToken ct);

    Task<AiRunDto?> GetRunAsync(string projectId, Guid runId, CancellationToken ct);

    // Whether the plant is in the project (the plant sheet's "latest run" answers 404 for a foreign plant).
    Task<bool> PlantExistsAsync(string projectId, string plantId, CancellationToken ct);

    // The newest single-plant run of a plant (so the plant sheet finds a run after a reload), or null. The caller has
    // checked the plant is in the project.
    Task<AiRunDto?> LatestPlantRunAsync(string projectId, string plantId, CancellationToken ct);

    // False when the run is not in the project. Cancelling a run that already ended does nothing.
    Task<bool> CancelAsync(string projectId, Guid runId, CancellationToken ct);

    // Puts the failed plants of a finished run back in the queue. Null when the run is not in the project.
    Task<AiRunDto?> RetryFailedAsync(string userId, string projectId, Guid runId, CancellationToken ct);

    // ---- population runs (step 9, S4) ----

    // Queues a proposal run for a population. Null when the population is not in the project. Throws PedigreeException
    // (503 ai_unavailable, 403 ai_consent_required, 409 no_photos / run_active, 429 queue_full / daily_propose_limit);
    // a refusal makes no row and calls no provider.
    Task<AiRunDto?> StartProposalAsync(string userId, string projectId, int populationId, bool notifyByEmail, CancellationToken ct);

    // Scores a population again with traits the project already has. Null when the population is not in the project.
    Task<AiRunDto?> StartScoringAsync(string userId, string projectId, int populationId, StartScoringRequest request, CancellationToken ct);

    // Turns an approved proposal into traits and queues the score run, in one transaction. Null when the run is not
    // a proposal run of the project. 409 not_awaiting_approval when it was approved (or cancelled) already.
    Task<ApproveProposalResponse?> ApproveProposalAsync(string userId, string projectId, Guid runId, ApproveProposalRequest request, CancellationToken ct);

    Task<bool> PopulationExistsAsync(string projectId, int populationId, CancellationToken ct);

    // The newest proposal or score run of a population, or null.
    Task<AiRunDto?> LatestPopulationRunAsync(string projectId, int populationId, CancellationToken ct);
}

public partial class AiRunService : IAiRunService
{
    // One call asks about at most this many traits (the prompt builder's own limit).
    private const int MaxTraitsPerRun = AiPromptBuilder.MaxTraits;
    private const int DefaultItemSeconds = 120;

    private readonly AppDbContext _db;
    private readonly AiOptions _options;
    private readonly IAiConsentService _consent;
    private readonly TimeProvider _time;
    private readonly ITraitService _traits;

    public AiRunService(AppDbContext db, IOptions<AiOptions> options, IAiConsentService consent, TimeProvider time, ITraitService traits)
    {
        _db = db;
        _options = options.Value;
        _consent = consent;
        _time = time;
        _traits = traits;
    }

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    // ---- start ----

    public async Task<AiRunDto?> StartPlantRunAsync(string userId, string projectId, string plantId, IReadOnlyList<int>? traitIds, CancellationToken ct)
    {
        EnsureEnabled();
        if (await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is null) return null;
        await EnsureConsentAsync(userId, ct);

        var traits = await ResolveTraitsAsync(projectId, traitIds, ct);

        if (!await _db.PlantPhotos.AnyAsync(p => p.ProjectId == projectId && p.PlantId == plantId, ct))
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.NoPhotos, "This plant has no photos yet. Add one first.");
        }
        var now = Now;
        var run = new AiRun
        {
            Id = Guid.NewGuid(),
            ProjectId = projectId,
            UserId = userId,
            Kind = AiRunKinds.Plant,
            PlantId = plantId,
            Status = AiRunStatuses.Queued,
            TraitIds = traits.Select(t => t.Id).ToList(),
            TotalItems = 1,
            QueuedAt = now,
            Model = _options.Model.Trim().Length > 60 ? _options.Model.Trim()[..60] : _options.Model.Trim(),
            PromptVersion = 1,
        };

        // The duplicate check, the room check, the cap check and the insert are one unit per user: on Postgres a
        // transaction-scoped advisory lock keyed on the user makes two quick requests take turns, and the unique
        // index on active plant runs is the backstop whatever else happens.
        await using var tx = _db.Database.IsNpgsql() ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (tx is not null)
        {
            await LockUserAsync(userId, ct);
            // A withdrawal that committed while this request waited for the lock is seen now.
            await EnsureConsentAsync(userId, ct);
        }
        if (await _db.AiRuns.AnyAsync(r => r.ProjectId == projectId && r.Kind == AiRunKinds.Plant && AiRunStatuses.Active.Contains(r.Status)
                && _db.AiRunItems.Any(i => i.RunId == r.Id && i.PlantId == plantId), ct))
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.RunActive, "The AI is already working on this plant.");
        }
        await EnsureRoomAsync(userId, plants: 1, plantRun: true, ct);
        await PauseIfCapReachedAsync(run, userId, now, ct);
        _db.AiRuns.Add(run);
        _db.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = projectId, PlantId = plantId, Status = AiItemStatuses.Pending });
        try
        {
            await _db.SaveChangesAsync(ct);
            if (tx is not null) await tx.CommitAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation })
        {
            _db.ChangeTracker.Clear();
            throw PedigreeException.Conflict(null, PedigreeCodes.RunActive, "The AI is already working on this plant.");
        }
        return await ToDtoAsync(run, plantId, ct);
    }

    // pg_advisory_xact_lock on a hash of the user id: held until the surrounding transaction ends.
    private async Task LockUserAsync(string userId, CancellationToken ct)
    {
        var key = StableHash(userId);
        await _db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock({key})", ct);
        // FOR SHARE on the user row: a consent withdrawal (FOR UPDATE on the same row) waits for this request, or
        // was first and the consent check after this lock sees it. Lock order stays users first.
        await _db.Database.ExecuteSqlAsync($"SELECT 1 FROM users WHERE \"userId\" = {userId} FOR SHARE", ct);
    }

    private static long StableHash(string text)
    {
        // FNV-1a, 64 bit: the same on every instance and run (string.GetHashCode is not).
        var hash = 14695981039346656037UL;
        foreach (var b in System.Text.Encoding.UTF8.GetBytes(text))
        {
            hash = (hash ^ b) * 1099511628211UL;
        }
        return unchecked((long)hash);
    }

    // ---- read ----

    public async Task<AiRunDto?> GetRunAsync(string projectId, Guid runId, CancellationToken ct)
    {
        var run = await _db.AiRuns.AsNoTracking().FirstOrDefaultAsync(r => r.ProjectId == projectId && r.Id == runId, ct);
        return run is null ? null : await ToDtoAsync(run, await PlantOfAsync(run, ct), ct);
    }

    public async Task<bool> PlantExistsAsync(string projectId, string plantId, CancellationToken ct) =>
        await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is not null;

    public async Task<AiRunDto?> LatestPlantRunAsync(string projectId, string plantId, CancellationToken ct)
    {
        var run = await _db.AiRuns.AsNoTracking()
            .Where(r => r.ProjectId == projectId && r.Kind == AiRunKinds.Plant && _db.AiRunItems.Any(i => i.RunId == r.Id && i.PlantId == plantId))
            .OrderByDescending(r => r.QueuedAt).ThenByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);
        return run is null ? null : await ToDtoAsync(run, plantId, ct);
    }

    // ---- cancel ----

    public async Task<bool> CancelAsync(string projectId, Guid runId, CancellationToken ct)
    {
        var run = await _db.AiRuns.FirstOrDefaultAsync(r => r.ProjectId == projectId && r.Id == runId, ct);
        if (run is null) return false;
        if (!AiRunStatuses.IsActive(run.Status) && run.Status != AiRunStatuses.AwaitingApproval) return true;

        var now = Now;
        // A plant being scored right now finishes cancelling in the worker (its answer is discarded); everything
        // else is cancelled here, in one save.
        var running = await _db.AiRunItems.AnyAsync(i => i.RunId == run.Id && i.Status == AiItemStatuses.Running, ct);
        if (!running)
        {
            var pending = await _db.AiRunItems.Where(i => i.RunId == run.Id && i.Status == AiItemStatuses.Pending).ToListAsync(ct);
            foreach (var item in pending)
            {
                item.Status = AiItemStatuses.Cancelled;
                item.FinishedAt = now;
            }
            if (run.Kind == AiRunKinds.Propose)
            {
                // What the model said about the plants and the unapproved draft are not kept for a stopped run.
                await AiRunQueue.ClearDescriptionsAsync(_db, [run.Id], ct);
            }
        }

        if (_db.Database.IsRelational())
        {
            // Conditional: a cancel that races an approval (or the worker finishing) must not overwrite the status the
            // other one just set. Only a run that is still active or waiting for approval is moved.
            await _db.SaveChangesAsync(ct);
            var id = run.Id;
            var movable = AiRunStatuses.Active.Append(AiRunStatuses.AwaitingApproval).ToArray();
            if (running)
            {
                await _db.AiRuns.Where(r => r.Id == id && movable.Contains(r.Status)).ExecuteUpdateAsync(s => s.SetProperty(r => r.CancelRequested, true), ct);
            }
            else
            {
                await _db.AiRuns.Where(r => r.Id == id && movable.Contains(r.Status))
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(r => r.CancelRequested, true)
                        .SetProperty(r => r.Status, AiRunStatuses.Cancelled)
                        .SetProperty(r => r.PausedUntil, (DateTime?)null)
                        .SetProperty(r => r.FinishedAt, now)
                        .SetProperty(r => r.ProposalJson, (string?)null), ct);
            }
            return true;
        }

        run.CancelRequested = true;
        if (!running)
        {
            run.Status = AiRunStatuses.Cancelled;
            run.PausedUntil = null;
            run.FinishedAt = now;
            if (run.Kind == AiRunKinds.Propose) run.ProposalJson = null;
        }
        await _db.SaveChangesAsync(ct);
        return true;
    }

    // ---- retry ----

    public async Task<AiRunDto?> RetryFailedAsync(string userId, string projectId, Guid runId, CancellationToken ct)
    {
        var run = await _db.AiRuns.FirstOrDefaultAsync(r => r.ProjectId == projectId && r.Id == runId, ct);
        if (run is null) return null;

        // Same unit as a start: one transaction per user on Postgres, so two retries (or a retry and a start) take
        // turns at the queue caps, and the run is read again once the lock is held.
        await using var tx = _db.Database.IsNpgsql() ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (tx is not null)
        {
            await LockUserAsync(userId, ct);
            await _db.Entry(run).ReloadAsync(ct);
        }

        if (AiRunStatuses.IsActive(run.Status))
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.RunActive, "This run is still going.");
        }
        EnsureEnabled();
        if (run.Status is not (AiRunStatuses.DoneWithErrors or AiRunStatuses.Failed))
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.NothingToRetry, "There is nothing to try again in this run.");
        }

        var items = await _db.AiRunItems
            .Where(i => i.RunId == run.Id && (i.Status == AiItemStatuses.Failed || i.Status == AiItemStatuses.Pending))
            .ToListAsync(ct);
        // A proposal run whose last step (the synthesis) failed has no failed plant, but it can still be tried again.
        var synthesisOnly = items.Count == 0 && run.Kind == AiRunKinds.Propose && run.Status == AiRunStatuses.Failed
            && await _db.AiRunItems.AnyAsync(i => i.RunId == run.Id && i.Status == AiItemStatuses.Done && i.Description != null, ct);
        if (items.Count == 0 && !synthesisOnly)
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.NothingToRetry, "There is nothing to try again in this run.");
        }
        await EnsureConsentAsync(userId, ct);
        await EnsureRoomAsync(userId, items.Count, plantRun: run.Kind == AiRunKinds.Plant, ct);

        var now = Now;
        foreach (var item in items)
        {
            item.Status = AiItemStatuses.Pending;
            item.Attempts = 0;
            item.ErrorCode = null;
            item.LeaseUntil = null;
            item.StartedAt = null;
            item.FinishedAt = null;
            item.DurationMs = null;
        }
        run.Status = AiRunStatuses.Queued;
        run.QueuedAt = now;
        run.FinishedAt = null;
        run.PausedUntil = null;
        run.UnavailableSince = null;
        run.ErrorCode = null;
        run.CancelRequested = false;
        run.FailedItems = 0;
        run.SynthesisAttempts = 0;
        await PauseIfCapReachedAsync(run, userId, now, ct);
        try
        {
            await _db.SaveChangesAsync(ct);
            if (tx is not null) await tx.CommitAsync(ct);
        }
        catch (DbUpdateException)
        {
            // The one-active-population-run index: another run of this population started meanwhile.
            _db.ChangeTracker.Clear();
            throw PedigreeException.Conflict(null, PedigreeCodes.RunActive, "Another AI run of this population is going.");
        }
        return await ToDtoAsync(run, await PlantOfAsync(run, ct), ct);
    }

    // ---- shared checks ----

    private void EnsureEnabled()
    {
        if (!_options.Enabled)
        {
            throw new PedigreeException(null, PedigreeCodes.AiUnavailable, "AI suggestions are not available.", 503);
        }
    }

    private async Task EnsureConsentAsync(string userId, CancellationToken ct)
    {
        if (!await _consent.HasValidConsentAsync(userId, ct))
        {
            throw new PedigreeException(null, PedigreeCodes.AiConsentRequired, "Agree to the AI notice first.", 403);
        }
    }

    // The traits a plant run fills: the ones asked for, or every AI trait of the project. All must be this project's
    // and "AI can suggest"; a foreign, missing, archived or not-AI id gets the same answer.
    private async Task<List<TraitDefinition>> ResolveTraitsAsync(string projectId, IReadOnlyList<int>? requested, CancellationToken ct)
    {
        var query = _db.TraitDefinitions.AsNoTracking()
            .Where(t => t.ProjectId == projectId && t.AiSuggest && !t.IsArchived);
        if (requested is null)
        {
            var all = await query.OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id).Take(MaxTraitsPerRun).ToListAsync(ct);
            if (all.Count == 0)
            {
                throw new PedigreeException("traitIds", PedigreeCodes.NoAiTraits, "No trait lets the AI suggest yet. Turn on \"AI can suggest\" on a trait first.");
            }
            return all;
        }

        var ids = requested.Distinct().ToList();
        if (ids.Count == 0 || ids.Count > MaxTraitsPerRun)
        {
            throw new PedigreeException("traitIds", PedigreeCodes.InvalidInput, $"Choose between 1 and {MaxTraitsPerRun} traits.");
        }
        var found = await query.Where(t => ids.Contains(t.Id)).OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id).ToListAsync(ct);
        if (found.Count != ids.Count)
        {
            throw new PedigreeException("traitIds", PedigreeCodes.TraitNotFound, "One of those traits is not in this project or does not let the AI suggest.");
        }
        return found;
    }

    // Queue room: per-user plant runs, per-user plants waiting, and the site-wide plants waiting.
    private async Task EnsureRoomAsync(string userId, int plants, bool plantRun, CancellationToken ct)
    {
        if (plantRun && await _db.AiRuns.CountAsync(r => r.UserId == userId && r.Kind == AiRunKinds.Plant && AiRunStatuses.Active.Contains(r.Status), ct)
            >= _options.MaxQueuedPlantRunsPerUser)
        {
            throw Full();
        }

        var waiting = _db.AiRunItems.Where(i => (i.Status == AiItemStatuses.Pending || i.Status == AiItemStatuses.Running)
            && _db.AiRuns.Any(r => r.Id == i.RunId && AiRunStatuses.Active.Contains(r.Status)));
        if (await waiting.CountAsync(i => _db.AiRuns.Any(r => r.Id == i.RunId && r.UserId == userId), ct) + plants > _options.MaxQueuedPlantsPerUser) throw Full();
        if (await waiting.CountAsync(ct) + plants > _options.MaxQueuedPlants) throw Full();
    }

    private static PedigreeException Full() =>
        new(null, PedigreeCodes.QueueFull, "The AI queue is full. Try again later.", 429) { RetryAfterSeconds = 60 };

    // A run started when the day's budget is already used waits for the reset instead of looking stuck.
    private async Task PauseIfCapReachedAsync(AiRun run, string userId, DateTime now, CancellationToken ct)
    {
        var usage = await AiRunQueue.UsageTodayAsync(_db, userId, now, ct);
        if (!usage.CapReached(_options.DailyScorePlantsPerUser)) return;
        run.Status = AiRunStatuses.PausedCap;
        run.PausedUntil = AiRunQueue.NextReset(now);
    }

    // ---- DTO ----

    private async Task<string?> PlantOfAsync(AiRun run, CancellationToken ct) =>
        run.Kind != AiRunKinds.Plant
            ? null
            : await _db.AiRunItems.AsNoTracking().Where(i => i.RunId == run.Id).OrderBy(i => i.Id).Select(i => i.PlantId).FirstOrDefaultAsync(ct);

    private async Task<AiRunDto> ToDtoAsync(AiRun run, string? plantId, CancellationToken ct)
    {
        var waitingForWorker = run.Status is AiRunStatuses.Queued or AiRunStatuses.Running or AiRunStatuses.WaitingForAi;
        int queuedAhead = 0;
        int? minutes = null;
        if (waitingForWorker)
        {
            // A bare number: runs of anybody that were queued first and still hold the worker.
            queuedAhead = await _db.AiRuns.AsNoTracking().CountAsync(r => r.QueuedAt < run.QueuedAt
                && (r.Status == AiRunStatuses.Queued || r.Status == AiRunStatuses.Running || r.Status == AiRunStatuses.WaitingForAi), ct);

            // A proposal run has one more step after its plants: the text-only synthesis.
            var remaining = Math.Max(0, run.TotalItems - run.DoneItems - run.FailedItems - run.SkippedItems) + (run.Kind == AiRunKinds.Propose ? 1 : 0);
            var recent = await _db.AiRunItems.AsNoTracking()
                .Where(i => i.Status == AiItemStatuses.Done && i.DurationMs != null)
                .OrderByDescending(i => i.FinishedAt).Take(20).Select(i => i.DurationMs!.Value).ToListAsync(ct);
            var seconds = recent.Count == 0 ? DefaultItemSeconds : Math.Max(1, (int)(recent.Average() / 1000));
            minutes = (int)Math.Ceiling(remaining * (double)seconds / 60);
        }

        return new AiRunDto
        {
            Id = run.Id,
            Kind = run.Kind,
            Status = run.Status,
            PopulationId = run.PopulationId,
            PlantId = plantId,
            Total = run.TotalItems,
            Done = run.DoneItems,
            Failed = run.FailedItems,
            Skipped = run.SkippedItems,
            QueuedAhead = queuedAhead,
            EstimatedMinutes = minutes,
            PausedUntil = run.PausedUntil,
            ErrorCode = run.ErrorCode,
            QueuedAt = run.QueuedAt,
            StartedAt = run.StartedAt,
            FinishedAt = run.FinishedAt,
            TraitIds = run.TraitIds.ToList(),
            Proposal = await ProposalOfAsync(run, ct),
        };
    }
}
