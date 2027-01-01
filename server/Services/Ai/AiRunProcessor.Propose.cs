using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Ai;

// Step 9, S4: the two stages of a proposal run. Stage 1 describes one sampled plant per item (photos in, short
// plain text out, kept on the item only until the proposal is written). Stage 2 is one text-only call for the whole
// run, made when no plant is left to describe.
public sealed partial class AiRunProcessor
{
    // A description is a few short words per slot: it never needs the scoring answer budget.
    internal const int DescribeMaxTokens = 400;

    // Least answer room the synthesis call may be left with (8 traits of up to 6 options each need about 2000).
    internal const int MinSynthesisTokens = 900;

    // A proposal run that failed keeps its descriptions so "try again" can finish without describing every plant
    // again. They are not kept for ever: this long after the run ended they are deleted (try again then redoes the
    // plants).
    public static readonly TimeSpan FailedProposalKeep = TimeSpan.FromHours(24);

    private async Task SweepOldFailedProposalsAsync(DateTime now, CancellationToken ct)
    {
        var cutoff = now - FailedProposalKeep;
        var ids = await _db.AiRuns
            .Where(r => r.Kind == AiRunKinds.Propose && r.Status == AiRunStatuses.Failed && r.FinishedAt != null && r.FinishedAt < cutoff
                && _db.AiRunItems.Any(i => i.RunId == r.Id && i.Description != null))
            .Select(r => r.Id).Take(50).ToListAsync(ct);
        if (ids.Count == 0) return;
        await AiRunQueue.ClearDescriptionsAsync(_db, ids, ct);
        await _db.SaveChangesAsync(ct);
    }

    // ---- stage 1 ----

    private async Task DescribeItemAsync(AiRun run, AiRunItem item, long started, CancellationToken ct)
    {
        var photos = await _db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == run.ProjectId && p.PlantId == item.PlantId)
            .OrderByDescending(p => p.CreatedAt).ThenByDescending(p => p.PhotoId)
            .Take(_options.MaxPhotosPerPlant)
            .Select(p => new { p.ObjectKey, p.CreatedAt })
            .ToListAsync(ct);
        if (photos.Count == 0)
        {
            await EndItemAsync(run, item, AiItemStatuses.NoPhotos, null, started, ct);
            return;
        }

        var (images, storageFailed) = await ReadImagesAsync(run, photos.OrderBy(p => p.CreatedAt).Select(p => p.ObjectKey).ToList(), ct);
        if (images.Count == 0)
        {
            if (storageFailed) await FailOrRetryAsync(run, item, AiErrorCodes.StorageError, started, ct);
            else await EndItemAsync(run, item, AiItemStatuses.NoPhotos, AiErrorCodes.NoReadablePhotos, started, ct);
            return;
        }

        var prompt = AiPromptBuilder.BuildDescribe();
        var maxTokens = Math.Min(_options.NumPredict, DescribeMaxTokens);
        if (!FitsContext(prompt, images.Count, maxTokens))
        {
            await EndItemAsync(run, item, AiItemStatuses.Failed, AiErrorCodes.PromptTooLarge, started, ct);
            return;
        }
        var timeout = TimeSpan.FromSeconds(_options.PerPlantTimeoutSeconds);
        var result = await CallAsync(run, new AiCall(prompt.System, prompt.UserText, images, prompt.Schema, maxTokens, _options.NumCtx, timeout), timeout, ct);

        if (result.Failure is { } failure)
        {
            if (failure == AiFailure.Unavailable) await MarkUnavailableAsync(run, item, ct);
            else await FailOrRetryAsync(run, item, CodeFor(failure), started, ct);
            return;
        }
        var description = AiProposalValidator.ParseDescription(result.Json);
        if (description is null)
        {
            await FailOrRetryAsync(run, item, AiErrorCodes.InvalidOutput, started, ct);
            return;
        }
        var json = AiProposalValidator.SerializeDescription(description);
        if (json.Length > AiRunItem.MaxDescriptionLength)
        {
            await FailOrRetryAsync(run, item, AiErrorCodes.InvalidOutput, started, ct);
            return;
        }
        await WriteDescriptionAsync(run, item, json, started, ct);
    }

    // The description is written under the same rules as a suggestion: the user row locked FOR SHARE (a consent
    // withdrawal waits for this write, or was first and the answer is discarded), the run and item read again.
    private async Task WriteDescriptionAsync(AiRun run, AiRunItem item, string json, long started, CancellationToken ct)
    {
        var relational = _db.Database.IsRelational();
        await using var tx = relational ? await _db.Database.BeginTransactionAsync(ct) : null;
        try
        {
            if (relational)
            {
                await _db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM users WHERE \"userId\" = {run.UserId} FOR SHARE").ToListAsync(ct);
            }
            var standing = await StandingAsync(run, item, ct);
            if (standing != Standing.Mine || !_options.Enabled || !await _consent.HasValidConsentAsync(run.UserId, ct))
            {
                if (tx is not null) await tx.RollbackAsync(ct);
                await DiscardAsync(run, item, standing, ct);
                return;
            }

            var now = Now;
            item.Description = json;
            SetFinished(item, AiItemStatuses.Done, null, now, started);
            await _db.SaveChangesAsync(ct);
            var open = await AiRunQueue.RecountAsync(_db, run, ct);
            ApplyRunProgress(run, open, now);
            await _db.SaveChangesAsync(ct);
            if (tx is not null) await tx.CommitAsync(ct);
            Log(run, item);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (DbUpdateException ex)
        {
            _logger.LogWarning("AI run {RunId}: writing a description failed ({ErrorType})", run.Id, ex.GetType().Name);
            _db.ChangeTracker.Clear();
            if (tx is not null) await tx.RollbackAsync(ct);
            await EndAfterWriteFailureAsync(run.Id, item.Id, ct);
        }
    }

    // ---- stage 2 ----

    // True when it did work (a call, or ending the run); false when the run was not ours to touch any more.
    private async Task<bool> SynthesizeAsync(AiRun run, CancellationToken ct)
    {
        if (!await MarkRunningAsync(run, Now, ct)) return false;

        var rows = await _db.AiRunItems.AsNoTracking()
            .Where(i => i.RunId == run.Id && i.Status == AiItemStatuses.Done && i.Description != null)
            .OrderBy(i => i.Id).Select(i => new { i.PlantId, i.Description })
            .ToListAsync(ct);
        var sample = new List<AiSamplePlant>();
        foreach (var row in rows)
        {
            if (AiProposalValidator.ReadStoredDescription(row.Description) is { } description)
            {
                sample.Add(new AiSamplePlant("S" + (sample.Count + 1), row.PlantId, description));
            }
        }
        if (sample.Count < 2)
        {
            await EndRunAsync(run, AiRunStatuses.Failed, AiErrorCodes.NotEnoughPlants, ct);
            return true;
        }

        // Only this project's own AI traits are offered for reuse; never another project's.
        var existing = (await _db.TraitDefinitions.AsNoTracking().Include(t => t.Options)
                .Where(t => t.ProjectId == run.ProjectId && t.AiSuggest && !t.IsArchived)
                .OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id)
                .Take(AiProposalRules.MaxExistingTraitsInPrompt)
                .ToListAsync(ct))
            .Select(t => new AiExistingTrait(t.Id, t.Name, t.Type, t.AiHowToJudge,
                t.Options.OrderBy(o => o.Position).Select(o => (o.Label, o.AiNote)).ToList()))
            .ToList();

        // The context window holds the descriptions, the existing traits and the answer. Existing traits go first
        // when it is too tight; the answer is never squeezed below what a full proposal needs.
        AiPrompt prompt;
        int maxTokens;
        while (true)
        {
            prompt = AiPromptBuilder.BuildSynthesis(sample, existing);
            maxTokens = Math.Min(AiOptions.MaxNumPredict, _options.NumCtx - TextTokens(prompt) - 64);
            if (maxTokens >= MinSynthesisTokens || existing.Count == 0) break;
            existing.RemoveAt(existing.Count - 1);
        }
        if (maxTokens < MinSynthesisTokens)
        {
            await EndRunAsync(run, AiRunStatuses.Failed, AiErrorCodes.PromptTooLarge, ct);
            return true;
        }

        var timeout = TimeSpan.FromSeconds(_options.ProposeTimeoutSeconds);
        var result = await CallAsync(run, new AiCall(prompt.System, prompt.UserText, [], prompt.Schema, maxTokens, _options.NumCtx, timeout), timeout, ct);

        if (result.Failure is { } failure)
        {
            if (failure == AiFailure.Unavailable) await MarkRunUnavailableAsync(run, ct);
            else await SynthesisFailedAsync(run, CodeFor(failure), ct);
            return true;
        }
        var validation = AiProposalValidator.ValidateSynthesis(result.Json, sample, existing);
        if (!validation.Parsed || validation.Proposal is null)
        {
            await SynthesisFailedAsync(run, AiErrorCodes.InvalidOutput, ct);
            return true;
        }
        await WriteProposalAsync(run, validation.Proposal, ct);
        return true;
    }

    // Queued or waiting -> running, conditionally: a cancel or a consent withdrawal that landed meanwhile wins.
    private async Task<bool> MarkRunningAsync(AiRun run, DateTime now, CancellationToken ct)
    {
        if (_db.Database.IsRelational())
        {
            var id = run.Id;
            var active = AiRunStatuses.Active;
            var moved = await _db.AiRuns.Where(r => r.Id == id && active.Contains(r.Status) && !r.CancelRequested)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(r => r.Status, AiRunStatuses.Running)
                    .SetProperty(r => r.StartedAt, r => r.StartedAt ?? now)
                    .SetProperty(r => r.PausedUntil, (DateTime?)null), ct);
            await _db.Entry(run).ReloadAsync(ct);
            return moved > 0;
        }
        if (!AiRunStatuses.IsActive(run.Status) || run.CancelRequested) return false;
        run.Status = AiRunStatuses.Running;
        run.StartedAt ??= now;
        run.PausedUntil = null;
        await _db.SaveChangesAsync(ct);
        return true;
    }

    // The run row again: Mine only while it is still running and nobody asked to cancel.
    private async Task<Standing> RunStandingAsync(AiRun run, CancellationToken ct)
    {
        await _db.Entry(run).ReloadAsync(ct);
        if (_db.Entry(run).State == EntityState.Detached) return Standing.Gone;
        if (run.Status is not (AiRunStatuses.Queued or AiRunStatuses.Running)) return Standing.Gone;
        return run.CancelRequested ? Standing.CancelRequested : Standing.Mine;
    }

    private async Task EndRunAsync(AiRun run, string status, string errorCode, CancellationToken ct)
    {
        if (await RunStandingAsync(run, ct) != Standing.Mine)
        {
            _db.ChangeTracker.Clear();
            return;
        }
        run.Status = status;
        run.ErrorCode = errorCode;
        run.FinishedAt = Now;
        run.PausedUntil = null;
        run.UnavailableSince = null;
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("AI run {RunId} ended: {Status} ({Code})", run.Id, status, errorCode);
    }

    private async Task SynthesisFailedAsync(AiRun run, string errorCode, CancellationToken ct)
    {
        if (await RunStandingAsync(run, ct) != Standing.Mine)
        {
            _db.ChangeTracker.Clear();
            return;
        }
        run.UnavailableSince = null;
        run.SynthesisAttempts++;
        if (run.SynthesisAttempts < _options.MaxAttempts)
        {
            // Stays running: the next step tries again, after the other runs that are waiting.
            run.Status = AiRunStatuses.Queued;
            await _db.SaveChangesAsync(ct);
            _logger.LogInformation("AI run {RunId} will try the synthesis again ({Code})", run.Id, errorCode);
            return;
        }
        run.Status = AiRunStatuses.Failed;
        run.ErrorCode = errorCode;
        run.FinishedAt = Now;
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("AI run {RunId} ended: {Status} ({Code})", run.Id, run.Status, errorCode);
    }

    private async Task MarkRunUnavailableAsync(AiRun run, CancellationToken ct)
    {
        if (await RunStandingAsync(run, ct) != Standing.Mine)
        {
            _db.ChangeTracker.Clear();
            return;
        }
        ApplyUnavailable(run, Now);
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("AI run {RunId} is waiting for the AI ({Status})", run.Id, run.Status);
    }

    // The proposal is written in one transaction with the descriptions' deletion: afterwards nothing the model said
    // about a plant is left in the database except what the breeder will approve.
    private async Task WriteProposalAsync(AiRun run, AiProposal proposal, CancellationToken ct)
    {
        var relational = _db.Database.IsRelational();
        await using var tx = relational ? await _db.Database.BeginTransactionAsync(ct) : null;
        try
        {
            if (relational)
            {
                await _db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM users WHERE \"userId\" = {run.UserId} FOR SHARE").ToListAsync(ct);
            }
            var standing = await RunStandingAsync(run, ct);
            if (standing != Standing.Mine || !_options.Enabled || !await _consent.HasValidConsentAsync(run.UserId, ct))
            {
                if (tx is not null) await tx.RollbackAsync(ct);
                if (standing == Standing.Gone)
                {
                    _db.ChangeTracker.Clear();
                }
                else if (standing == Standing.CancelRequested)
                {
                    await FinishCancelAsync(run, Now, ct);
                }
                else if (!_options.Enabled)
                {
                    // AI was switched off while the model was thinking: the run waits for it to come back.
                    run.Status = AiRunStatuses.Queued;
                    await _db.SaveChangesAsync(ct);
                }
                else
                {
                    await AiRunQueue.CancelActiveRunsAsync(_db, run.UserId, AiErrorCodes.ConsentWithdrawn, Now, ct);
                    await _db.SaveChangesAsync(ct);
                }
                return;
            }

            var now = Now;
            await AiRunQueue.RecountAsync(_db, run, ct);
            run.ProposalJson = ProposalJson.Serialize(proposal);
            run.Status = AiRunStatuses.AwaitingApproval;
            run.FinishedAt = now;
            run.PausedUntil = null;
            run.UnavailableSince = null;
            run.ErrorCode = null;
            await AiRunQueue.ClearDescriptionsAsync(_db, [run.Id], ct);
            await _db.SaveChangesAsync(ct);
            if (tx is not null) await tx.CommitAsync(ct);
            _logger.LogInformation("AI run {RunId} has a proposal ready ({Traits} traits)", run.Id, proposal.Traits.Count);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw;
        }
        catch (DbUpdateException ex)
        {
            _logger.LogWarning("AI run {RunId}: writing the proposal failed ({ErrorType})", run.Id, ex.GetType().Name);
            _db.ChangeTracker.Clear();
            if (tx is not null) await tx.RollbackAsync(ct);
            await SynthesisFailedAfterWriteAsync(run.Id, ct);
        }
    }

    private async Task SynthesisFailedAfterWriteAsync(Guid runId, CancellationToken ct)
    {
        var run = await _db.AiRuns.FirstOrDefaultAsync(r => r.Id == runId, ct);
        if (run is null || !AiRunStatuses.IsActive(run.Status)) return;
        await SynthesisFailedAsync(run, AiErrorCodes.WriteFailed, ct);
    }
}
