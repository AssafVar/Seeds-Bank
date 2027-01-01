using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Services.Ai;

// One step of the AI queue: pick the next plant, ask the model, write the suggestions. The hosted worker calls
// RunNextAsync in a loop; tests call it directly, so nothing here waits on a timer. One scope (one DbContext) per
// step.
//
// Logs carry run ids, item ids, statuses, durations and counts only. Never a prompt, a photo, the model's answer,
// a reason, a trait note, or an exception's text or ToString (a provider exception can carry any of them).
public sealed partial class AiRunProcessor
{
    // Slack on top of the per-plant timeout before the item's lease counts as abandoned.
    private static readonly TimeSpan LeaseSlack = TimeSpan.FromSeconds(30);
    // A provider that stays away this long fails the run (the plants stay queued for a retry).
    public static readonly TimeSpan UnavailableGiveUp = TimeSpan.FromHours(3);
    private static readonly TimeSpan MinBackoff = TimeSpan.FromSeconds(30);

    private readonly AppDbContext _db;
    private readonly IAiVisionClient _client;
    private readonly IFileStorage _storage;
    private readonly IPlantImageProcessor _images;
    private readonly IAiConsentService _consent;
    private readonly AiOptions _options;
    private readonly TimeProvider _time;
    private readonly ILogger<AiRunProcessor> _logger;

    public AiRunProcessor(
        AppDbContext db, IAiVisionClient client, IFileStorage storage, IPlantImageProcessor images, IAiConsentService consent,
        IOptions<AiOptions> options, TimeProvider time, ILogger<AiRunProcessor> logger)
    {
        _db = db;
        _client = client;
        _storage = storage;
        _images = images;
        _consent = consent;
        _options = options.Value;
        _time = time;
        _logger = logger;
    }

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    // True when it handled one item (call again at once); false when there is nothing to do right now.
    public async Task<bool> RunNextAsync(CancellationToken ct)
    {
        if (!_options.Enabled) return false;
        var now = Now;
        await RecoverExpiredLeasesAsync(now, ct);
        await SweepOldFailedProposalsAsync(now, ct);
        await ReleaseHeldAsync(ct);

        var runs = await _db.AiRuns
            .Where(r => (r.Status == AiRunStatuses.Queued || r.Status == AiRunStatuses.Running
                || ((r.Status == AiRunStatuses.WaitingForAi || r.Status == AiRunStatuses.PausedCap) && (r.PausedUntil == null || r.PausedUntil <= now)))
            // A run that only has held plants left waits for the release step; it is not picked until one is pending.
            && (r.CancelRequested
                || !_db.AiRunItems.Any(i => i.RunId == r.Id && i.Status == AiItemStatuses.Held)
                || _db.AiRunItems.Any(i => i.RunId == r.Id && (i.Status == AiItemStatuses.Pending || i.Status == AiItemStatuses.Running))))
            .OrderBy(r => r.QueuedAt).ThenBy(r => r.Id)
            .Take(50)
            .ToListAsync(ct);

        var consentByUser = new Dictionary<string, bool>();
        var usageByUser = new Dictionary<string, AiUsageToday>();

        foreach (var run in runs)
        {
            // An earlier run of this same user may have cancelled this one (consent withdrawn).
            if (run.Status is not (AiRunStatuses.Queued or AiRunStatuses.Running or AiRunStatuses.WaitingForAi or AiRunStatuses.PausedCap)) continue;

            // Consent and the Ai:Enabled switch are read again for every plant, never cached across plants.
            if (!consentByUser.TryGetValue(run.UserId, out var consented))
            {
                consented = await _consent.HasValidConsentAsync(run.UserId, ct);
                consentByUser[run.UserId] = consented;
            }
            if (!consented)
            {
                await AiRunQueue.CancelActiveRunsAsync(_db, run.UserId, AiErrorCodes.ConsentWithdrawn, now, ct);
                await _db.SaveChangesAsync(ct);
                continue;
            }

            if (run.CancelRequested)
            {
                await FinishCancelAsync(run, now, ct);
                continue;
            }

            if (!usageByUser.TryGetValue(run.UserId, out var usage))
            {
                usage = await AiRunQueue.UsageTodayAsync(_db, run.UserId, now, ct);
                usageByUser[run.UserId] = usage;
            }
            if (usage.CapReached(_options.DailyScorePlantsPerUser))
            {
                run.Status = AiRunStatuses.PausedCap;
                run.PausedUntil = AiRunQueue.NextReset(now);
                await _db.SaveChangesAsync(ct);
                continue;
            }

            var item = await _db.AiRunItems
                .Where(i => i.RunId == run.Id && i.Status == AiItemStatuses.Pending)
                .OrderBy(i => i.Attempts).ThenBy(i => i.Id)
                .FirstOrDefaultAsync(ct);
            if (item is null)
            {
                if (run.Kind == AiRunKinds.Propose)
                {
                    // Every described plant is in: the text-only synthesis writes the proposal. A plant still being
                    // described (a lease not yet expired) holds it back.
                    if (await _db.AiRunItems.AnyAsync(i => i.RunId == run.Id && i.Status == AiItemStatuses.Running, ct)) continue;
                    if (await SynthesizeAsync(run, ct)) return true;
                    continue;
                }
                await FinalizeRunAsync(run, now, ct);
                continue;
            }

            if (!await ClaimAsync(run, item, now, ct)) continue;
            await ProcessItemAsync(run, item, ct);
            return true;
        }
        return false;
    }

    // ---- recovery ----

    // An item still "running" past its lease was abandoned (the process stopped mid-call). It goes back to pending
    // with the attempt counted, or fails when attempts are used up. Consent and the cap are checked again as usual.
    private async Task RecoverExpiredLeasesAsync(DateTime now, CancellationToken ct)
    {
        var stale = await _db.AiRunItems.Where(i => i.Status == AiItemStatuses.Running && i.LeaseUntil != null && i.LeaseUntil < now).ToListAsync(ct);
        if (stale.Count == 0) return;

        var owners = await _db.AiRuns.Where(r => stale.Select(i => i.RunId).Contains(r.Id)).Select(r => new { r.Id, r.UserId }).ToListAsync(ct);
        foreach (var item in stale)
        {
            // The abandoned call may have reached the model: it counts against the day.
            var owner = owners.FirstOrDefault(o => o.Id == item.RunId);
            if (owner is not null) AiRunQueue.RecordCall(_db, owner.UserId, now, "interrupted");
            item.Attempts++;
            item.LeaseUntil = null;
            if (item.Attempts >= _options.MaxAttempts)
            {
                item.Status = AiItemStatuses.Failed;
                item.ErrorCode = AiErrorCodes.Interrupted;
                item.FinishedAt = now;
            }
            else
            {
                item.Status = AiItemStatuses.Pending;
            }
        }
        await _db.SaveChangesAsync(ct);

        var runIds = stale.Select(i => i.RunId).Distinct().ToList();
        foreach (var run in await _db.AiRuns.Where(r => runIds.Contains(r.Id) && AiRunStatuses.Active.Contains(r.Status)).ToListAsync(ct))
        {
            await FinalizeRunAsync(run, now, ct);
        }
    }

    // ---- claim ----

    private async Task<bool> ClaimAsync(AiRun run, AiRunItem item, DateTime now, CancellationToken ct)
    {
        var lease = now + TimeSpan.FromSeconds(_options.PerPlantTimeoutSeconds) + LeaseSlack;
        if (_db.Database.IsRelational())
        {
            // The conditional update is the claim: only one caller can move the item from pending to running.
            var id = item.Id;
            var rows = await _db.AiRunItems.Where(i => i.Id == id && i.Status == AiItemStatuses.Pending)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(i => i.Status, AiItemStatuses.Running)
                    .SetProperty(i => i.StartedAt, now)
                    .SetProperty(i => i.LeaseUntil, lease), ct);
            if (rows == 0) return false;
            await _db.Entry(item).ReloadAsync(ct);
        }
        else
        {
            item.Status = AiItemStatuses.Running;
            item.StartedAt = now;
            item.LeaseUntil = lease;
        }

        if (_db.Database.IsRelational())
        {
            // Also conditional: a consent withdrawal or a cancel may have ended the run since it was read, and a
            // stale copy must never bring it back to "running".
            var runId = run.Id;
            var active = AiRunStatuses.Active;
            var moved = await _db.AiRuns.Where(r => r.Id == runId && active.Contains(r.Status))
                .ExecuteUpdateAsync(s => s
                    .SetProperty(r => r.Status, AiRunStatuses.Running)
                    .SetProperty(r => r.StartedAt, r => r.StartedAt ?? now)
                    .SetProperty(r => r.PausedUntil, (DateTime?)null), ct);
            var itemId = item.Id;
            if (moved == 0)
            {
                await _db.AiRunItems.Where(i => i.Id == itemId && i.Status == AiItemStatuses.Running)
                    .ExecuteUpdateAsync(s => s.SetProperty(i => i.Status, AiItemStatuses.Cancelled).SetProperty(i => i.LeaseUntil, (DateTime?)null).SetProperty(i => i.FinishedAt, now), ct);
                await _db.Entry(item).ReloadAsync(ct);
                await _db.Entry(run).ReloadAsync(ct);
                return false;
            }
            await _db.Entry(run).ReloadAsync(ct);
            return true;
        }

        run.Status = AiRunStatuses.Running;
        run.StartedAt ??= now;
        run.PausedUntil = null;
        await _db.SaveChangesAsync(ct);
        return true;
    }

    // ---- one plant ----

    private async Task ProcessItemAsync(AiRun run, AiRunItem item, CancellationToken ct)
    {
        var started = _time.GetTimestamp();
        var projectId = run.ProjectId;
        var plantId = item.PlantId;

        if (run.Kind == AiRunKinds.Propose)
        {
            await DescribeItemAsync(run, item, started, ct);
            return;
        }

        // The write targets come from the run and the item, never from anything the model says.
        var traitIds = run.TraitIds.ToList();
        var traits = await _db.TraitDefinitions.AsNoTracking().Include(t => t.Options)
            .Where(t => t.ProjectId == projectId && traitIds.Contains(t.Id) && t.AiSuggest && !t.IsArchived)
            .OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id)
            .ToListAsync(ct);
        if (traits.Count == 0)
        {
            // Every trait was deleted, archived or switched off since the run was queued: nothing to ask.
            await EndItemAsync(run, item, AiItemStatuses.Done, null, started, ct);
            return;
        }

        // A trait the breeder already confirmed for this plant is not asked about again.
        var confirmedTraitIds = await _db.PlantObservations.AsNoTracking()
            .Where(o => o.ProjectId == projectId && o.PlantId == plantId && o.Confirmed && traitIds.Contains(o.TraitId))
            .Select(o => o.TraitId).Distinct().ToListAsync(ct);
        var asked = traits.Where(t => !confirmedTraitIds.Contains(t.Id)).Take(AiPromptBuilder.MaxTraits).ToList();
        if (asked.Count == 0)
        {
            await EndItemAsync(run, item, AiItemStatuses.SkippedConfirmed, null, started, ct);
            return;
        }

        // The newest photos, shown to the model oldest first. Keys come from this plant's own rows only.
        var photos = (await _db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId && p.PlantId == plantId)
            .OrderByDescending(p => p.CreatedAt).ThenByDescending(p => p.PhotoId)
            .Take(_options.MaxPhotosPerPlant)
            .Select(p => new { p.ObjectKey, p.TakenOn, p.CreatedAt })
            .ToListAsync(ct))
            .OrderBy(p => p.CreatedAt).ToList();
        if (photos.Count == 0)
        {
            await EndItemAsync(run, item, AiItemStatuses.NoPhotos, null, started, ct);
            return;
        }

        var (images, storageFailed) = await ReadImagesAsync(run, photos.Select(p => p.ObjectKey).ToList(), ct);
        if (images.Count == 0)
        {
            if (storageFailed)
            {
                await FailOrRetryAsync(run, item, AiErrorCodes.StorageError, started, ct);
            }
            else
            {
                await EndItemAsync(run, item, AiItemStatuses.NoPhotos, AiErrorCodes.NoReadablePhotos, started, ct);
            }
            return;
        }

        // The context window (Ai:NumCtx) holds the photos, the trait text and the answer. A prompt that would not fit
        // is cut by asking about fewer traits, never sent to be silently truncated by the model server.
        var specs = asked.Select(ToSpec).ToList();
        var prompt = AiPromptBuilder.BuildScoring(specs);
        while (!FitsContext(prompt, images.Count) && specs.Count > 1)
        {
            specs.RemoveAt(specs.Count - 1);
            prompt = AiPromptBuilder.BuildScoring(specs);
        }
        if (!FitsContext(prompt, images.Count))
        {
            await EndItemAsync(run, item, AiItemStatuses.Failed, AiErrorCodes.PromptTooLarge, started, ct);
            return;
        }
        var timeout = TimeSpan.FromSeconds(_options.PerPlantTimeoutSeconds);
        var call = new AiCall(prompt.System, prompt.UserText, images, prompt.Schema, _options.NumPredict, _options.NumCtx, timeout);

        var result = await CallAsync(run, call, timeout, ct);

        if (result.Failure is { } failure)
        {
            if (failure == AiFailure.Unavailable)
            {
                await MarkUnavailableAsync(run, item, ct);
                return;
            }
            await FailOrRetryAsync(run, item, CodeFor(failure), started, ct);
            return;
        }

        var validation = AiOutputValidator.Validate(result.Json, specs);
        if (!validation.Parsed)
        {
            await FailOrRetryAsync(run, item, AiErrorCodes.InvalidOutput, started, ct);
            return;
        }

        var observedOn = photos.Max(p => p.TakenOn);
        await WriteAsync(run, item, asked, validation.Answers, observedOn, started, ct);
    }

    // Reads and shrinks a plant's photos. A photo that is gone or not a picture is skipped; any other failure sets
    // storageFailed.
    private async Task<(List<byte[]> Images, bool StorageFailed)> ReadImagesAsync(AiRun run, IReadOnlyList<string> objectKeys, CancellationToken ct)
    {
        var images = new List<byte[]>();
        var storageFailed = false;
        foreach (var key in objectKeys)
        {
            try
            {
                await using var stored = await _storage.OpenReadAsync(key, ct);
                images.Add(await _images.ResizeForAiAsync(stored, _options.ImageLongEdge, _options.JpegQuality, ct));
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (FileNotFoundException)
            {
                // A photo deleted since the run was queued: skip it, never fail the run.
            }
            catch (PedigreeException)
            {
                // Not a readable picture, too big or too busy to decode: skip this photo.
            }
            catch (Exception ex)
            {
                _logger.LogWarning("AI run {RunId}: photo read failed ({ErrorType})", run.Id, ex.GetType().Name);
                storageFailed = true;
            }
        }
        return (images, storageFailed);
    }

    // One provider call with its timeout. The call reached the model: it is on the day's record at once, whatever
    // happens to the answer next (a cancel, a withdrawal or a retry later cannot take it off). Only "provider not
    // there" is free.
    private async Task<AiCallResult> CallAsync(AiRun run, AiCall call, TimeSpan timeout, CancellationToken ct)
    {
        AiCallResult result;
        using (var cts = CancellationTokenSource.CreateLinkedTokenSource(ct))
        {
            cts.CancelAfter(timeout + TimeSpan.FromSeconds(15));
            try
            {
                result = await _client.CallAsync(call, cts.Token);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (OperationCanceledException)
            {
                result = AiCallResult.Fail(AiFailure.Timeout);
            }
            catch (Exception ex)
            {
                // The provider contract is "return a failure"; an exception is a bug there. Its text is not logged.
                _logger.LogWarning("AI run {RunId}: provider call threw ({ErrorType})", run.Id, ex.GetType().Name);
                result = AiCallResult.Fail(AiFailure.BadResponse);
            }
        }

        if (result.Failure != AiFailure.Unavailable)
        {
            AiRunQueue.RecordCall(_db, run.UserId, Now, result.Failure?.ToString().ToLowerInvariant() ?? AiUsageOutcomes.Ok);
            await _db.SaveChangesAsync(ct);
        }
        return result;
    }

    // Measured on qwen3-vl:4b-instruct (Ollama 0.40.25), photos at a 512 px long edge: 1 photo = 1306 prompt tokens,
    // 2 = 2372, 5 = 5486, so about 1040 to 1070 tokens a photo and about 240 for the system text, one trait and
    // the schema. 1200 is that plus about 10 percent. A larger long edge costs more; scaled by area from 512.
    internal const int TokensPerImage = 1200;

    internal int ImageTokens() =>
        (int)Math.Ceiling(TokensPerImage * Math.Max(1.0, Math.Pow(_options.ImageLongEdge / 512.0, 2)));

    // Text counts three characters a token (pessimistic); the answer budget (NumPredict) is reserved too.
    internal bool FitsContext(AiPrompt prompt, int images) => FitsContext(prompt, images, _options.NumPredict);

    internal bool FitsContext(AiPrompt prompt, int images, int maxTokens) =>
        TextTokens(prompt) + images * ImageTokens() + maxTokens <= _options.NumCtx;

    internal static int TextTokens(AiPrompt prompt) =>
        (prompt.System.Length + prompt.UserText.Length + prompt.Schema.ToJsonString().Length + 2) / 3;

    private static AiTraitSpec ToSpec(TraitDefinition t) => new(
        t.Id, t.Name,
        t.Type switch { TraitTypes.Scale => AiTraitType.Scale, TraitTypes.Boolean => AiTraitType.Boolean, _ => AiTraitType.Category },
        t.AiHowToJudge,
        t.Options.OrderBy(o => o.Position).Select(o => new AiOptionSpec(o.Id, o.Label, o.AiNote)).ToList());

    private static string CodeFor(AiFailure failure) => failure switch
    {
        AiFailure.Timeout => AiErrorCodes.Timeout,
        AiFailure.Empty => AiErrorCodes.Empty,
        AiFailure.Truncated => AiErrorCodes.Truncated,
        _ => AiErrorCodes.InvalidOutput,
    };

    // ---- the write ----

    // One transaction per plant. The user row is locked FOR SHARE (a consent withdrawal waits for this write, or
    // was first and the result is discarded) and the plant row FOR UPDATE (nothing new can be typed for this plant
    // meanwhile), then its observations of these traits are locked and read again: a value the breeder confirmed a
    // moment ago is never overwritten.
    private async Task WriteAsync(
        AiRun run, AiRunItem item, List<TraitDefinition> asked, IReadOnlyList<AiAnswer> answers, DateOnly observedOn,
        long started, CancellationToken ct)
    {
        var relational = _db.Database.IsRelational();
        await using var tx = relational ? await _db.Database.BeginTransactionAsync(ct) : null;
        try
        {
            var projectId = run.ProjectId;
            var plantId = item.PlantId;
            var traitIds = asked.Select(t => t.Id).ToArray();
            if (relational)
            {
                await _db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM users WHERE \"userId\" = {run.UserId} FOR SHARE").ToListAsync(ct);
                await _db.Database.SqlQuery<int>($"SELECT 1 AS \"Value\" FROM project_items WHERE project_id = {projectId} AND plant_id = {plantId} FOR UPDATE").ToListAsync(ct);
                await _db.Database.SqlQuery<long>($"SELECT id AS \"Value\" FROM plant_observations WHERE project_id = {projectId} AND plant_id = {plantId} AND trait_id = ANY({traitIds}) ORDER BY id FOR UPDATE").ToListAsync(ct);
            }

            // Still ours? Cancelled, consent withdrawn or the plant deleted while the model was thinking: discard.
            var standing = await StandingAsync(run, item, ct);
            if (standing != Standing.Mine || !_options.Enabled || !await _consent.HasValidConsentAsync(run.UserId, ct))
            {
                if (tx is not null) await tx.RollbackAsync(ct);
                await DiscardAsync(run, item, standing, ct);
                return;
            }

            var now = Now;
            // Read without tracking: after the locks the rows must be read from the database, never from a stale
            // tracked copy (a value the breeder confirmed a moment ago).
            var existing = await _db.PlantObservations.AsNoTracking()
                .Where(o => o.ProjectId == projectId && o.PlantId == plantId && traitIds.Contains(o.TraitId))
                .ToListAsync(ct);
            var written = 0;
            foreach (var answer in answers)
            {
                var rows = existing.Where(o => o.TraitId == answer.TraitId).ToList();
                // A confirmed value (typed, measured or an accepted suggestion) is never overwritten or competed with.
                if (rows.Any(o => o.Confirmed)) continue;
                var clientId = AiClientIds.For(run.Id, plantId, answer.TraitId);
                // A retried plant finds its own row from the first try.
                if (rows.Any(o => o.ClientId == clientId)) continue;

                foreach (var old in rows.Where(o => o.Source == ObservationSources.AiSuggested && !o.Confirmed))
                {
                    // Deleted by key (the row was read untracked); the database ignores it if it is already gone.
                    var tracked = _db.ChangeTracker.Entries<PlantObservation>().FirstOrDefault(e => e.Entity.Id == old.Id);
                    if (tracked is not null) tracked.State = EntityState.Deleted;
                    else _db.Entry(new PlantObservation { Id = old.Id }).State = EntityState.Deleted;
                }
                _db.PlantObservations.Add(new PlantObservation
                {
                    ProjectId = projectId,
                    PlantId = plantId,
                    TraitId = answer.TraitId,
                    OptionId = answer.OptionId,
                    BoolValue = answer.BoolValue,
                    ObservedOn = observedOn,
                    Source = ObservationSources.AiSuggested,
                    Confirmed = false,
                    CreatedAt = now,
                    ClientId = clientId,
                    AiConfidence = answer.Confidence,
                    AiReason = answer.Reason.Length == 0 ? null : answer.Reason,
                    AiRunId = run.Id,
                });
                written++;
            }
            if (written > 0) await ServiceWrites.TouchProjectAsync(_db, projectId, now);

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
            // A trait option, the plant or the project was removed under us, or a database rule refused the row.
            _logger.LogWarning("AI run {RunId}: writing the suggestions failed ({ErrorType})", run.Id, ex.GetType().Name);
            _db.ChangeTracker.Clear();
            if (tx is not null) await tx.RollbackAsync(ct);
            await EndAfterWriteFailureAsync(run.Id, item.Id, ct);
        }
    }

    private async Task EndAfterWriteFailureAsync(Guid runId, long itemId, CancellationToken ct)
    {
        var item = await _db.AiRunItems.FirstOrDefaultAsync(i => i.Id == itemId, ct);
        var run = await _db.AiRuns.FirstOrDefaultAsync(r => r.Id == runId, ct);
        if (item is null || run is null || item.Status != AiItemStatuses.Running) return;
        SetFinished(item, AiItemStatuses.Failed, AiErrorCodes.WriteFailed, Now, null);
        await _db.SaveChangesAsync(ct);
        var open = await AiRunQueue.RecountAsync(_db, run, ct);
        ApplyRunProgress(run, open, Now);
        await _db.SaveChangesAsync(ct);
    }

    private enum Standing { Mine, CancelRequested, Gone }

    // Reads the item and run again. Anything but Mine means the result must not be written.
    private async Task<Standing> StandingAsync(AiRun run, AiRunItem item, CancellationToken ct)
    {
        await _db.Entry(item).ReloadAsync(ct);
        await _db.Entry(run).ReloadAsync(ct);
        if (_db.Entry(item).State == EntityState.Detached || _db.Entry(run).State == EntityState.Detached) return Standing.Gone;
        if (item.Status != AiItemStatuses.Running) return Standing.Gone;
        if (run.Status is not (AiRunStatuses.Queued or AiRunStatuses.Running)) return Standing.Gone;
        return run.CancelRequested ? Standing.CancelRequested : Standing.Mine;
    }

    // The answer is not written. Why decides what happens to the item.
    private async Task DiscardAsync(AiRun run, AiRunItem item, Standing standing, CancellationToken ct)
    {
        var now = Now;
        if (standing == Standing.Gone)
        {
            // Cancelled or deleted by someone else (consent withdrawal, the API's cancel): they finished the books.
            _db.ChangeTracker.Clear();
            return;
        }
        if (standing == Standing.CancelRequested)
        {
            item.Status = AiItemStatuses.Cancelled;
            item.LeaseUntil = null;
            item.FinishedAt = now;
            await _db.SaveChangesAsync(ct);
            await FinishCancelAsync(run, now, ct);
            return;
        }
        if (!_options.Enabled)
        {
            // AI was switched off while the model was thinking: keep the plant queued.
            item.Status = AiItemStatuses.Pending;
            item.LeaseUntil = null;
            await _db.SaveChangesAsync(ct);
            return;
        }
        // Consent is no longer valid: everything the user has queued is cancelled, this answer is dropped.
        await AiRunQueue.CancelActiveRunsAsync(_db, run.UserId, AiErrorCodes.ConsentWithdrawn, now, ct);
        await _db.SaveChangesAsync(ct);
    }

    // ---- ending an item without a write ----

    private async Task EndItemAsync(AiRun run, AiRunItem item, string status, string? errorCode, long started, CancellationToken ct)
    {
        if (await StandingAsync(run, item, ct) != Standing.Mine)
        {
            await DiscardAfterStandingAsync(run, item, ct);
            return;
        }
        var now = Now;
        SetFinished(item, status, errorCode, now, started);
        await _db.SaveChangesAsync(ct);
        var open = await AiRunQueue.RecountAsync(_db, run, ct);
        ApplyRunProgress(run, open, now);
        await _db.SaveChangesAsync(ct);
        Log(run, item);
    }

    private async Task DiscardAfterStandingAsync(AiRun run, AiRunItem item, CancellationToken ct)
    {
        if (_db.Entry(item).State != EntityState.Detached && _db.Entry(run).State != EntityState.Detached
            && item.Status == AiItemStatuses.Running && run.CancelRequested)
        {
            await DiscardAsync(run, item, Standing.CancelRequested, ct);
            return;
        }
        _db.ChangeTracker.Clear();
    }

    // A failed try: back of the queue for another attempt, or failed for good with a stable code.
    private async Task FailOrRetryAsync(AiRun run, AiRunItem item, string errorCode, long started, CancellationToken ct)
    {
        if (await StandingAsync(run, item, ct) != Standing.Mine)
        {
            await DiscardAfterStandingAsync(run, item, ct);
            return;
        }
        var now = Now;
        run.UnavailableSince = null;
        item.Attempts++;
        if (item.Attempts < _options.MaxAttempts)
        {
            // Pending again; the picker puts first-try plants ahead of retries.
            item.Status = AiItemStatuses.Pending;
            item.LeaseUntil = null;
            await _db.SaveChangesAsync(ct);
            _logger.LogInformation("AI item {ItemId} of run {RunId} will be retried ({Code})", item.Id, run.Id, errorCode);
            return;
        }
        SetFinished(item, AiItemStatuses.Failed, errorCode, now, started);
        await _db.SaveChangesAsync(ct);
        var open = await AiRunQueue.RecountAsync(_db, run, ct);
        ApplyRunProgress(run, open, now);
        await _db.SaveChangesAsync(ct);
        Log(run, item);
    }

    // The provider is not there: the plant goes back unharmed (no attempt spent) and the run waits, backing off
    // 30 s, then half of how long it has been away, up to Ai:ProviderRetryMaxMinutes; after three hours it fails.
    private async Task MarkUnavailableAsync(AiRun run, AiRunItem item, CancellationToken ct)
    {
        if (await StandingAsync(run, item, ct) != Standing.Mine)
        {
            await DiscardAfterStandingAsync(run, item, ct);
            return;
        }
        item.Status = AiItemStatuses.Pending;
        item.LeaseUntil = null;
        ApplyUnavailable(run, Now);
        await _db.SaveChangesAsync(ct);
        _logger.LogInformation("AI run {RunId} is waiting for the AI ({Status})", run.Id, run.Status);
    }

    private void ApplyUnavailable(AiRun run, DateTime now)
    {
        run.UnavailableSince ??= now;
        if (now - run.UnavailableSince >= UnavailableGiveUp)
        {
            run.Status = AiRunStatuses.Failed;
            run.ErrorCode = AiErrorCodes.AiUnavailable;
            run.FinishedAt = now;
            run.PausedUntil = null;
        }
        else
        {
            var wait = (now - run.UnavailableSince.Value) / 2;
            var max = TimeSpan.FromMinutes(_options.ProviderRetryMaxMinutes);
            if (wait < MinBackoff) wait = MinBackoff;
            if (wait > max) wait = max;
            run.Status = AiRunStatuses.WaitingForAi;
            run.PausedUntil = now + wait;
        }
    }

    // ---- run level ----

    private async Task FinishCancelAsync(AiRun run, DateTime now, CancellationToken ct)
    {
        var pending = await _db.AiRunItems.Where(i => i.RunId == run.Id && (i.Status == AiItemStatuses.Pending || i.Status == AiItemStatuses.Held)).ToListAsync(ct);
        foreach (var item in pending)
        {
            item.Status = AiItemStatuses.Cancelled;
            item.FinishedAt = now;
        }
        await AiRunQueue.RecountAsync(_db, run, ct);
        await AiRunQueue.ClearDescriptionsAsync(_db, [run.Id], ct);
        run.Status = AiRunStatuses.Cancelled;
        run.PausedUntil = null;
        run.FinishedAt = now;
        await _db.SaveChangesAsync(ct);
    }

    private async Task FinalizeRunAsync(AiRun run, DateTime now, CancellationToken ct)
    {
        // The run row was read a moment ago; a consent withdrawal or a cancel may have ended it since. Never turn
        // such a run into "done".
        await _db.Entry(run).ReloadAsync(ct);
        if (_db.Entry(run).State == EntityState.Detached || !AiRunStatuses.IsActive(run.Status)) return;
        var open = await AiRunQueue.RecountAsync(_db, run, ct);
        ApplyRunProgress(run, open, now);
        if (_db.Database.IsRelational())
        {
            // Conditional: a cancel or a withdrawal between the reload and this write is not overwritten with
            // "done". The tracked copy is then read again.
            var id = run.Id;
            var active = AiRunStatuses.Active;
            var status = run.Status;
            var finished = run.FinishedAt;
            var paused = run.PausedUntil;
            var since = run.UnavailableSince;
            var (d, f, s) = (run.DoneItems, run.FailedItems, run.SkippedItems);
            await _db.AiRuns.Where(r => r.Id == id && active.Contains(r.Status))
                .ExecuteUpdateAsync(u => u
                    .SetProperty(r => r.Status, status)
                    .SetProperty(r => r.FinishedAt, finished)
                    .SetProperty(r => r.PausedUntil, paused)
                    .SetProperty(r => r.UnavailableSince, since)
                    .SetProperty(r => r.DoneItems, d)
                    .SetProperty(r => r.FailedItems, f)
                    .SetProperty(r => r.SkippedItems, s), ct);
            await _db.Entry(run).ReloadAsync(ct);
            return;
        }
        await _db.SaveChangesAsync(ct);
    }

    // The run's status after an item: finished when nothing is open, cancelled when a cancel was asked for.
    private static void ApplyRunProgress(AiRun run, int open, DateTime now)
    {
        if (run.Status is AiRunStatuses.Cancelled or AiRunStatuses.Failed) return;
        if (run.CancelRequested && open == 0)
        {
            run.Status = AiRunStatuses.Cancelled;
            run.FinishedAt = now;
            return;
        }
        if (open > 0) return;
        // A proposal run is not finished when its plants are: the synthesis is still to come.
        if (run.Kind == AiRunKinds.Propose && run.Status is AiRunStatuses.Queued or AiRunStatuses.Running or AiRunStatuses.WaitingForAi or AiRunStatuses.PausedCap)
        {
            return;
        }
        run.Status = run.FailedItems == 0 ? AiRunStatuses.Done : AiRunStatuses.DoneWithErrors;
        run.FinishedAt = now;
        run.PausedUntil = null;
        run.UnavailableSince = null;
    }

    private void SetFinished(AiRunItem item, string status, string? errorCode, DateTime now, long? started)
    {
        item.Status = status;
        item.ErrorCode = errorCode;
        item.LeaseUntil = null;
        item.FinishedAt = now;
        if (started is { } s) item.DurationMs = (int)Math.Min(int.MaxValue, _time.GetElapsedTime(s).TotalMilliseconds);
    }

    private void Log(AiRun run, AiRunItem item) =>
        _logger.LogInformation("AI item {ItemId} of run {RunId} finished: {Status} in {Ms} ms ({Code})",
            item.Id, run.Id, item.Status, item.DurationMs, item.ErrorCode);
}
