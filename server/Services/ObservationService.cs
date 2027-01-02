using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Seeds;

namespace SeedsBank.Server.Services;

public class ObservationService : IObservationService
{
    private readonly AppDbContext _db;
    private readonly TimeProvider _time;

    public ObservationService(AppDbContext db) : this(db, TimeProvider.System)
    {
    }

    public ObservationService(AppDbContext db, TimeProvider time)
    {
        _db = db;
        _time = time;
    }

    private DateOnly UtcToday => DateOnly.FromDateTime(_time.GetUtcNow().UtcDateTime);

    // ---- list ----

    public async Task<PagedResultDto<ObservationDto>?> GetObservationsAsync(
        string projectId, string plantId, int? traitId, int page, int pageSize)
    {
        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPlantAsync(plantId) is null) return null;
        if (traitId is not null && !await _db.TraitDefinitions.AnyAsync(t => t.ProjectId == projectId && t.Id == traitId)) return null;

        var (p, size, skip) = InputRules.ClampPaging(page, pageSize);
        var query = _db.PlantObservations.AsNoTracking()
            .Where(o => o.ProjectId == projectId && o.PlantId == plantId && (traitId == null || o.TraitId == traitId));

        var total = await query.CountAsync();
        var rows = await query
            .OrderByDescending(o => o.ObservedOn).ThenByDescending(o => o.CreatedAt).ThenByDescending(o => o.Id)
            .Skip((int)skip)
            .Take(size)
            .ToListAsync();

        var labels = await OptionLabelsAsync(rows);
        return new PagedResultDto<ObservationDto>
        {
            Items = rows.Select(o => ToDto(o, labels)).ToList(),
            TotalCount = total,
            Page = p,
            PageSize = size,
        };
    }

    // ---- create ----

    // Writes that fight over the project row retry a few times; a retry re-reads, so a concurrent twin of the same
    // client id becomes a replay.
    private const int WriteAttempts = 3;

    // A sync that lost to the database more often than that is a "try again later" for the whole batch: 503,
    // never a 409 (the client treats 429 and 5xx as "nothing was applied, send it all again").
    private static PedigreeException SyncBusy() =>
        new(null, PedigreeCodes.WriteConflict, "That could not be saved just now. Try again in a moment.", StatusCodes.Status503ServiceUnavailable)
        {
            RetryAfterSeconds = 2,
        };

    // What the observation rules read from one item, typed (ObservationInput) or queued (SyncObservationItem).
    private readonly record struct Fields(int TraitId, System.Text.Json.JsonElement? Value, int? OptionId, DateOnly? ObservedOn, string? Note, string? Source);

    // The one per-item check, shared by the typed and the offline paths so they cannot drift apart: the trait is
    // live, then source, date, note and value in that order. Throws PedigreeException; adds nothing to the context.
    private static PlantObservation BuildRow(
        string projectId, string plantId, TraitDefinition trait, Fields item, string prefix,
        DateOnly today, DateOnly defaultDate, DateTime createdAt, Guid? clientId)
    {
        if (trait.IsArchived)
        {
            throw PedigreeException.Conflict(prefix + ".traitId", PedigreeCodes.TraitArchived, "This trait is archived. Restore it to record values.");
        }

        var source = TraitValueRules.ValidateSource(item.Source, prefix + ".source");
        var date = TraitValueRules.ValidateDate(item.ObservedOn ?? defaultDate, prefix + ".observedOn", today);
        var note = TraitValueRules.ValidateNote(item.Note, prefix + ".note");
        var value = TraitValueRules.ReadValue(trait, item.Value, item.OptionId, prefix);

        return new PlantObservation
        {
            ProjectId = projectId,
            PlantId = plantId,
            TraitId = trait.Id,
            NumericValue = value.Number,
            TextValue = value.Text,
            BoolValue = value.Bool,
            OptionId = value.OptionId,
            ObservedOn = date,
            Source = source,
            Confirmed = true,
            Note = note,
            CreatedAt = createdAt,
            ClientId = clientId,
        };
    }

    // A retry of an item carries the same plant, trait and value as the row stored under its client id. Only
    // those three are compared, read by type: the trait's limits, its archived flag and the date are not checked
    // again (they may have changed since, and the answer to a retry is the row that was stored). The day, note and
    // source do not count either (a date left out defaults to the day of the retry).
    private static bool ReplayMatches(PlantObservation stored, string plantId, TraitDefinition trait, Fields item, string prefix)
    {
        if (stored.PlantId != plantId || stored.TraitId != trait.Id) return false;
        var value = TraitValueRules.ReadValue(trait, item.Value, item.OptionId, prefix, checkLimits: false);
        return stored.NumericValue == value.Number && stored.TextValue == value.Text
            && stored.BoolValue == value.Bool && stored.OptionId == value.OptionId;
    }

    // Stored rows for these client ids, in this project only (an id is only ever a key inside its project).
    private async Task<Dictionary<Guid, PlantObservation>> LoadByClientIdsAsync(string projectId, IReadOnlyCollection<Guid> clientIds)
    {
        if (clientIds.Count == 0) return new Dictionary<Guid, PlantObservation>();
        var ids = clientIds.Cast<Guid?>().ToList();
        return (await _db.PlantObservations.AsNoTracking()
                // An AI row is never an answer to a client's replay (R-S2-4); its ids are in a reserved namespace anyway.
                .Where(o => o.ProjectId == projectId && ids.Contains(o.ClientId) && o.Source != ObservationSources.AiSuggested)
                .ToListAsync())
            .ToDictionary(o => o.ClientId!.Value);
    }

    // rejectReserved: the typed create refuses a reserved id for the whole request; the offline sync answers it
    // for that item alone (see SyncAsync).
    private static void CheckClientIds(IReadOnlyList<Guid?> clientIds, string field, bool rejectReserved = true)
    {
        var seen = new HashSet<Guid>();
        for (var i = 0; i < clientIds.Count; i++)
        {
            if (clientIds[i] is not { } id) continue;
            if (id == Guid.Empty) throw new PedigreeException($"items[{i}].{field}", PedigreeCodes.InvalidInput, "Send a real id for every item.");
            if (rejectReserved && AiClientIds.IsReserved(id)) throw new PedigreeException($"items[{i}].{field}", PedigreeCodes.InvalidInput, "That id cannot be used.");
            if (!seen.Add(id)) throw new PedigreeException($"items[{i}].{field}", PedigreeCodes.InvalidInput, "The same id is sent twice in one request.");
        }
    }

    public async Task<List<ObservationDto>?> CreateAsync(string projectId, string plantId, CreateObservationsRequest request) =>
        (await CreateBatchAsync(projectId, plantId, request))?.Items;

    public async Task<CreateObservationsResult?> CreateBatchAsync(string projectId, string plantId, CreateObservationsRequest request)
    {
        // The cap first, before any database work.
        var items = request.Items ?? new List<ObservationInput>();
        if (items.Count < 1 || items.Count > TraitValueRules.MaxObservationsPerRequest)
        {
            throw new PedigreeException("items", PedigreeCodes.InvalidInput, "Send 1 to 50 observations at a time.");
        }

        if (items.Any(i => i is null))
        {
            throw new PedigreeException("items", PedigreeCodes.InvalidInput, "Every item needs a trait and a value.");
        }

        CheckClientIds(items.Select(i => i.ClientId).ToList(), "clientId");
        var clientIds = items.Where(i => i.ClientId is not null).Select(i => i.ClientId!.Value).ToList();
        var traitIds = items.Select(i => i.TraitId).Distinct().ToList();

        // Lock order: the project row first (it also moves the project's last update). Nothing else here takes
        // a lock of its own: plant and trait rows are only read, and the insert's foreign keys share-lock them.
        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            var now = _time.GetUtcNow().UtcDateTime;
            await SeedQueries.LockProjectAsync(_db, projectId, now);

            if (await new ProjectScope(_db, projectId).FindPlantAsync(plantId) is null) return null;

            // One query for every trait the request names; a trait of another project or user is simply not
            // in the answer.
            var traits = (await _db.TraitDefinitions.AsNoTracking()
                    .Include(t => t.Options)
                    .Where(t => t.ProjectId == projectId && traitIds.Contains(t.Id))
                    .ToListAsync())
                .ToDictionary(t => t.Id);
            if (traits.Count != traitIds.Count) return null;

            var stored = await LoadByClientIdsAsync(projectId, clientIds);
            var today = UtcToday;
            var labels = traits.Values.SelectMany(t => t.Options).ToDictionary(o => o.Id, o => o.Label);
            var rows = new List<PlantObservation>(items.Count);
            var fresh = new List<PlantObservation>();
            var replays = 0;
            for (var i = 0; i < items.Count; i++)
            {
                var item = items[i];
                var prefix = $"items[{i}]";
                var fields = new Fields(item.TraitId, item.Value, item.OptionId, item.ObservedOn, item.Note, item.Source);

                // A client id that is already stored is answered with the stored row (or a conflict) before
                // anything else is checked: the retry of a saved value must not fail on what changed since.
                if (item.ClientId is { } id && stored.TryGetValue(id, out var existing))
                {
                    if (!ReplayMatches(existing, plantId, traits[item.TraitId], fields, prefix))
                    {
                        throw PedigreeException.Conflict(prefix + ".clientId", PedigreeCodes.ClientIdConflict,
                            "That id was already used for a different value.");
                    }
                    rows.Add(existing);
                    replays++;
                    continue;
                }

                var row = BuildRow(projectId, plantId, traits[item.TraitId], fields, prefix, today, today, now, item.ClientId);
                rows.Add(row);
                fresh.Add(row);
            }

            // One SaveChanges is one transaction: all rows or none.
            _db.PlantObservations.AddRange(fresh);
            await _db.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
            return new CreateObservationsResult(rows.Select(o => ToDto(o, labels)).ToList(), replays == items.Count);
        });
    }

    // ---- sync (the offline queue) ----

    private const int MaxSyncItems = 100;
    private static readonly TimeSpan MaxRecordedAge = TimeSpan.FromDays(60);

    public async Task<SyncObservationsResponse> SyncAsync(string projectId, SyncObservationsRequest request)
    {
        // The envelope: a malformed one is the only 400. Anything wrong with a single item is answered for that item.
        var items = request.Items ?? new List<SyncObservationItem>();
        if (items.Count < 1 || items.Count > MaxSyncItems)
        {
            throw new PedigreeException("items", PedigreeCodes.InvalidInput, "Send 1 to 100 scores at a time.");
        }
        if (items.Any(i => i is null))
        {
            throw new PedigreeException("items", PedigreeCodes.InvalidInput, "Every item needs an id, a plant, a trait and a value.");
        }
        CheckClientIds(items.Select(i => (Guid?)i.ClientId).ToList(), "clientId", rejectReserved: false);

        // Wrong-typed fields are read per item (a bad one is that item's rejection); what cannot be read yields no id here.
        var plantIds = items.Select(i => i.PlantId).Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!).Distinct().ToList();
        var traitIds = items.Select(i => ReadInt(i.TraitId)).Where(t => t is not null).Select(t => t!.Value).Distinct().ToList();
        var clientIds = items.Select(i => i.ClientId).ToList();

        // Lock order: the project row first, as everywhere; then only reads (plants, traits) and the insert's
        // foreign-key share locks. No account-level lock: scores have no per-user cap.
        var done = await ServiceWrites.RunAsync(_db, WriteAttempts, SyncBusy, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            var now = _time.GetUtcNow().UtcDateTime;
            await SeedQueries.LockProjectAsync(_db, projectId, now);

            var plants = (await _db.ProjectItems.AsNoTracking()
                    .Where(i => i.ProjectId == projectId && plantIds.Contains(i.PlantId))
                    .Select(i => i.PlantId)
                    .ToListAsync())
                .ToHashSet(StringComparer.Ordinal);
            var traits = (await _db.TraitDefinitions.AsNoTracking()
                    .Include(t => t.Options)
                    .Where(t => t.ProjectId == projectId && traitIds.Contains(t.Id))
                    .ToListAsync())
                .ToDictionary(t => t.Id);
            var stored = await LoadByClientIdsAsync(projectId, clientIds);
            var labels = traits.Values.SelectMany(t => t.Options).ToDictionary(o => o.Id, o => o.Label);
            var today = UtcToday;

            var outcome = new List<(SyncObservationResult Result, PlantObservation? Row)>(items.Count);
            var fresh = new List<PlantObservation>();
            for (var i = 0; i < items.Count; i++)
            {
                var item = items[i];
                var prefix = $"items[{i}]";
                try
                {
                    if (AiClientIds.IsReserved(item.ClientId))
                    {
                        throw new PedigreeException(prefix + ".clientId", PedigreeCodes.InvalidInput, "That id cannot be used.");
                    }
                    var traitId = ReadInt(item.TraitId) ?? throw new PedigreeException(prefix + ".traitId", PedigreeCodes.InvalidInput, "The trait must be a whole number.");
                    var fields = new Fields(traitId, item.Value, ReadOptionId(item.OptionId, prefix), ReadDay(item.ObservedOn, prefix),
                        ReadText(item.Note, prefix + ".note"), ReadText(item.Source, prefix + ".source"));
                    var recorded = ReadInstant(item.RecordedAt, prefix);

                    // A client id that is already stored is answered with the stored row (or a conflict) before
                    // anything else: the retry of a saved value must not fail on what changed since.
                    if (stored.TryGetValue(item.ClientId, out var existing))
                    {
                        if (string.IsNullOrWhiteSpace(item.PlantId) || !traits.TryGetValue(traitId, out var storedTrait)
                            || !ReplayMatches(existing, item.PlantId, storedTrait, fields, prefix))
                        {
                            throw new PedigreeException(prefix + ".clientId", PedigreeCodes.ClientIdConflict, "That id was already used for a different value.");
                        }
                        outcome.Add((new SyncObservationResult { ClientId = item.ClientId, Status = SyncStatuses.Replayed, Observation = ToDto(existing, labels) }, existing));
                        continue;
                    }

                    if (string.IsNullOrWhiteSpace(item.PlantId) || !plants.Contains(item.PlantId))
                    {
                        throw new PedigreeException(prefix + ".plantId", PedigreeCodes.PlantNotFound, "There is no such plant in this project.");
                    }
                    if (!traits.TryGetValue(traitId, out var trait))
                    {
                        throw new PedigreeException(prefix + ".traitId", PedigreeCodes.TraitNotFound, "There is no such trait in this project.");
                    }

                    // The phone's clock, kept inside the last 60 days and never ahead of the server.
                    var createdAt = recorded is { } r ? Clamp(r.UtcDateTime, now - MaxRecordedAge, now) : now;
                    var row = BuildRow(projectId, item.PlantId, trait, fields, prefix, today, DateOnly.FromDateTime(createdAt), createdAt, item.ClientId);
                    fresh.Add(row);
                    outcome.Add((new SyncObservationResult
                    {
                        ClientId = item.ClientId,
                        Status = SyncStatuses.Created,
                        Clamped = recorded is { } c && c.UtcDateTime != createdAt ? true : null,
                    }, row));
                }
                catch (PedigreeException ex)
                {
                    outcome.Add((Rejected(item.ClientId, ex.Code, ex.Field, ex.Message), null));
                }
                catch (Exception ex) when (ex is not OperationCanceledException && !IsDatabaseFailure(ex))
                {
                    // Anything else an odd item can trigger is that item's refusal, never the batch's failure.
                    outcome.Add((Rejected(item.ClientId, PedigreeCodes.InvalidInput, prefix, "That item could not be read."), null));
                }
            }

            _db.PlantObservations.AddRange(fresh);
            await _db.SaveChangesAsync();

            foreach (var (result, row) in outcome)
            {
                if (result.Status == SyncStatuses.Created) result.Observation = ToDto(row!, labels);
            }
            // Inside the transaction, so a database failure here is the same 503 as any other and nothing is kept.
            await FillSameDayCountsAsync(projectId, outcome);
            if (transaction is not null) await transaction.CommitAsync();
            return outcome;
        });

        return new SyncObservationsResponse { Results = done.Select(d => d.Result).ToList() };
    }

    private static SyncObservationResult Rejected(Guid clientId, string code, string? field, string message) => new()
    {
        ClientId = clientId,
        Status = SyncStatuses.Rejected,
        Code = code,
        Field = field,
        Message = message,
    };

    private static bool IsDatabaseFailure(Exception ex) =>
        ex is DbUpdateException or System.Data.Common.DbException
        || (ex is InvalidOperationException { InnerException: DbUpdateException or System.Data.Common.DbException });

    // ---- reading the loosely typed fields of a queued item ----

    private static bool IsAbsent(System.Text.Json.JsonElement? e) =>
        e is null or { ValueKind: System.Text.Json.JsonValueKind.Null or System.Text.Json.JsonValueKind.Undefined };

    // A whole number, or null when it is absent or is anything else.
    private static int? ReadInt(System.Text.Json.JsonElement? e) =>
        e is { ValueKind: System.Text.Json.JsonValueKind.Number } n && n.TryGetInt32(out var v) ? v : null;

    private static int? ReadOptionId(System.Text.Json.JsonElement? e, string prefix) =>
        IsAbsent(e) ? null : ReadInt(e) ?? throw new PedigreeException(prefix + ".optionId", PedigreeCodes.InvalidInput, "The option must be a whole number.");

    private static string? ReadText(System.Text.Json.JsonElement? e, string field)
    {
        if (IsAbsent(e)) return null;
        if (e!.Value.ValueKind != System.Text.Json.JsonValueKind.String)
        {
            throw new PedigreeException(field, PedigreeCodes.InvalidInput, "That must be text.");
        }
        try
        {
            return e.Value.GetString();
        }
        catch (InvalidOperationException)
        {
            throw new PedigreeException(field, PedigreeCodes.InvalidInput, "That is not valid text.");
        }
    }

    private static DateOnly? ReadDay(System.Text.Json.JsonElement? e, string prefix)
    {
        if (IsAbsent(e)) return null;
        if (e!.Value.ValueKind == System.Text.Json.JsonValueKind.String
            && ReadText(e, "observedOn") is { } text
            && DateOnly.TryParseExact(text, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var day))
        {
            return day;
        }
        throw new PedigreeException(prefix + ".observedOn", PedigreeCodes.InvalidInput, "The date must look like 2026-12-14.");
    }

    private static DateTimeOffset? ReadInstant(System.Text.Json.JsonElement? e, string prefix)
    {
        if (IsAbsent(e)) return null;
        if (e!.Value.ValueKind == System.Text.Json.JsonValueKind.String && e.Value.TryGetDateTimeOffset(out var at)) return at;
        throw new PedigreeException(prefix + ".recordedAt", PedigreeCodes.InvalidInput, "recordedAt must be a date and time.");
    }

    private static DateTime Clamp(DateTime value, DateTime min, DateTime max) => value < min ? min : value > max ? max : value;

    // For every saved value: how many OTHER values the plant has for that trait on that day. One grouped query.
    private async Task FillSameDayCountsAsync(string projectId, List<(SyncObservationResult Result, PlantObservation? Row)> outcome)
    {
        var saved = outcome.Where(o => o.Row is not null).Select(o => o.Row!).ToList();
        if (saved.Count == 0) return;

        var plantIds = saved.Select(r => r.PlantId).Distinct().ToList();
        var traitIds = saved.Select(r => r.TraitId).Distinct().ToList();
        var days = saved.Select(r => r.ObservedOn).Distinct().ToList();
        var counts = (await _db.PlantObservations.AsNoTracking()
                .Where(o => o.ProjectId == projectId && plantIds.Contains(o.PlantId) && traitIds.Contains(o.TraitId) && days.Contains(o.ObservedOn)
                    // An AI suggestion nobody confirmed is not a value, so it is no "other value" for the warning.
                    && (o.Source != ObservationSources.AiSuggested || o.Confirmed))
                .GroupBy(o => new { o.PlantId, o.TraitId, o.ObservedOn })
                .Select(g => new { g.Key.PlantId, g.Key.TraitId, g.Key.ObservedOn, Count = g.Count() })
                .ToListAsync())
            .ToDictionary(g => (g.PlantId, g.TraitId, g.ObservedOn), g => g.Count);

        foreach (var (result, row) in outcome)
        {
            if (row is null) continue;
            result.SameDayCount = Math.Max(0, counts.GetValueOrDefault((row.PlantId, row.TraitId, row.ObservedOn)) - 1);
        }
    }

    // ---- update ----

    public async Task<ObservationDto?> UpdateAsync(string projectId, string plantId, long observationId, UpdateObservationRequest request)
    {
        var observation = await FindAsync(projectId, plantId, observationId, track: true);
        if (observation is null) return null;

        var trait = await _db.TraitDefinitions.AsNoTracking().Include(t => t.Options)
            .FirstAsync(t => t.ProjectId == projectId && t.Id == observation.TraitId);
        if (trait.IsArchived)
        {
            throw PedigreeException.Conflict("traitId", PedigreeCodes.TraitArchived, "This trait is archived. Restore it to change its values.");
        }

        // A typed edit of an AI suggestion makes it the breeder's own value: typed (or measured), confirmed. It is
        // never left as a human value still labelled "AI, not confirmed" (R-S2-3).
        var wasAi = observation.Source == ObservationSources.AiSuggested;
        var source = request.Source is null
            ? (wasAi ? ObservationSources.Typed : observation.Source)
            : TraitValueRules.ValidateSource(request.Source, "source");
        var date = request.ObservedOn is null ? observation.ObservedOn : TraitValueRules.ValidateDate(request.ObservedOn, "observedOn", UtcToday);
        var note = TraitValueRules.ValidateNote(request.Note, "note");
        var value = TraitValueRules.ReadValue(trait, request.Value, request.OptionId, string.Empty);

        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            observation.NumericValue = value.Number;
            observation.TextValue = value.Text;
            observation.BoolValue = value.Bool;
            observation.OptionId = value.OptionId;
            observation.ObservedOn = date;
            observation.Source = source;
            if (wasAi) ConfirmedByBreeder(observation, _time.GetUtcNow().UtcDateTime);
            observation.Note = note;
            await ServiceWrites.TouchProjectAsync(_db, projectId, _time.GetUtcNow().UtcDateTime);
            await _db.SaveChangesAsync();
            return true;
        });

        var labels = trait.Options.ToDictionary(o => o.Id, o => o.Label);
        return ToDto(observation, labels);
    }

    // ---- confirm an AI suggestion ----

    public async Task<ObservationDto?> ConfirmAsync(string projectId, string plantId, long observationId, ConfirmObservationRequest? request)
    {
        var observation = await FindAsync(projectId, plantId, observationId, track: true);
        if (observation is null) return null;

        // A retry of a confirm-with-value that already happened: the row is now the breeder's own (typed, confirmed)
        // but still carries the AI id, which no client can have sent. Answer with the row as it is.
        var alreadyConfirmed = observation.Source != ObservationSources.AiSuggested
            && observation.Confirmed && observation.ClientId is { } aiId && AiClientIds.IsReserved(aiId);
        if (observation.Source != ObservationSources.AiSuggested && !alreadyConfirmed) return null;

        var trait = await _db.TraitDefinitions.AsNoTracking().Include(t => t.Options)
            .FirstAsync(t => t.ProjectId == projectId && t.Id == observation.TraitId);
        if (alreadyConfirmed) return ToDto(observation, trait.Options.ToDictionary(o => o.Id, o => o.Label));
        if (trait.IsArchived)
        {
            throw PedigreeException.Conflict("traitId", PedigreeCodes.TraitArchived, "This trait is archived. Restore it to change its values.");
        }

        // No value: accept the suggestion as it is. A value: the breeder's own, checked like a typed one.
        var changed = request is not null
            && (request.OptionId is not null || request.Value is { ValueKind: not System.Text.Json.JsonValueKind.Null and not System.Text.Json.JsonValueKind.Undefined });
        var value = changed ? TraitValueRules.ReadValue(trait, request!.Value, request.OptionId, string.Empty) : (ObservationValue?)null;

        if (changed || !observation.Confirmed)
        {
            await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
            {
                if (value is { } v)
                {
                    observation.NumericValue = v.Number;
                    observation.TextValue = v.Text;
                    observation.BoolValue = v.Bool;
                    observation.OptionId = v.OptionId;
                    observation.Source = ObservationSources.Typed;
                }
                ConfirmedByBreeder(observation, _time.GetUtcNow().UtcDateTime);
                await ServiceWrites.TouchProjectAsync(_db, projectId, _time.GetUtcNow().UtcDateTime);
                await _db.SaveChangesAsync();
                return true;
            });
        }

        return ToDto(observation, trait.Options.ToDictionary(o => o.Id, o => o.Label));
    }

    // The breeder accepted or replaced an AI suggestion: it is confirmed now, the model's confidence, reason and run
    // are cleared (they described a guess nobody stands behind any more), and the moment is kept for the ranking's
    // "targets moved" marker. The reserved client id stays: it is what makes a retry of this confirm idempotent.
    private static void ConfirmedByBreeder(PlantObservation observation, DateTime now)
    {
        observation.Confirmed = true;
        observation.AiConfidence = null;
        observation.AiReason = null;
        observation.AiRunId = null;
        observation.ConfirmedAt = now;
    }

    // ---- delete ----

    public async Task<bool> DeleteAsync(string projectId, string plantId, long observationId)
    {
        var observation = await FindAsync(projectId, plantId, observationId, track: true);
        if (observation is null) return false;

        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            _db.PlantObservations.Remove(observation);
            await ServiceWrites.TouchProjectAsync(_db, projectId, _time.GetUtcNow().UtcDateTime);
            await _db.SaveChangesAsync();
            return true;
        });
        return true;
    }

    // ---- helpers ----

    // The one lookup: project, plant and id together, never the id alone.
    private Task<PlantObservation?> FindAsync(string projectId, string plantId, long observationId, bool track)
    {
        var query = track ? _db.PlantObservations : _db.PlantObservations.AsNoTracking();
        return query.FirstOrDefaultAsync(o => o.ProjectId == projectId && o.PlantId == plantId && o.Id == observationId);
    }

    private async Task<Dictionary<int, string>> OptionLabelsAsync(IReadOnlyList<PlantObservation> rows)
    {
        var optionIds = rows.Where(o => o.OptionId is not null).Select(o => o.OptionId!.Value).Distinct().ToList();
        if (optionIds.Count == 0) return new Dictionary<int, string>();
        return await _db.TraitOptions.AsNoTracking()
            .Where(o => optionIds.Contains(o.Id))
            .ToDictionaryAsync(o => o.Id, o => o.Label);
    }

    internal static ObservationDto ToDto(PlantObservation o, IReadOnlyDictionary<int, string> optionLabels) => new()
    {
        Id = o.Id,
        PlantId = o.PlantId,
        TraitId = o.TraitId,
        Value = TraitValueRules.ValueOf(o),
        OptionId = o.OptionId,
        OptionLabel = o.OptionId is { } id ? optionLabels.GetValueOrDefault(id) : null,
        ObservedOn = o.ObservedOn,
        Source = o.Source,
        Confirmed = o.Confirmed,
        Note = o.Note,
        CreatedAt = o.CreatedAt,
        ClientId = o.ClientId,
        AiConfidence = o.AiConfidence,
        AiReason = o.AiReason,
    };
}

// How many AI suggestions wait for a decision, for a page of plants: one query
// whatever the page size. Counts traits, not rows, and only the traits the
// plant sheet shows a suggestion for (not archived, AI on), so a plant marked
// "Suggestions ready" always has something to decide.
internal static class PendingSuggestions
{
    public static async Task<Dictionary<string, int>> CountAsync(
        AppDbContext db, string projectId, IReadOnlyCollection<string> plantIds)
    {
        if (plantIds.Count == 0) return new Dictionary<string, int>(StringComparer.Ordinal);

        var rows = await (
            from o in db.PlantObservations.AsNoTracking()
            where o.ProjectId == projectId && plantIds.Contains(o.PlantId)
                && o.Source == ObservationSources.AiSuggested && !o.Confirmed
            join t in db.TraitDefinitions.AsNoTracking() on new { o.ProjectId, o.TraitId } equals new { t.ProjectId, TraitId = t.Id }
            where !t.IsArchived && t.AiSuggest
            select new { o.PlantId, o.TraitId }).Distinct().ToListAsync();

        return rows.GroupBy(r => r.PlantId, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.Count(), StringComparer.Ordinal);
    }
}

// The newest observation of every non-archived trait, for a page of plants:
// one query whatever the page size. An AI suggestion the breeder has not
// confirmed is not a value: it is ignored here, both as the row returned and as
// a "newer row" (so a newer-dated suggestion never hides an older confirmed
// value). Every reader of "the latest value" (plant list, offline bundle,
// stability) goes through these two methods.
internal static class LatestValues
{
    public static async Task<Dictionary<string, List<LatestValueDto>>> LoadAsync(
        AppDbContext db, string projectId, IReadOnlyCollection<string> plantIds)
    {
        var result = new Dictionary<string, List<LatestValueDto>>(StringComparer.Ordinal);
        if (plantIds.Count == 0) return result;

        // "Newest" = latest observed day, then latest entry, then highest id:
        // the rows with no newer row for the same plant and trait.
        var rows = await (
            from o in db.PlantObservations.AsNoTracking()
            where o.ProjectId == projectId && plantIds.Contains(o.PlantId)
                && (o.Source != ObservationSources.AiSuggested || o.Confirmed)
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId
                    && (n.Source != ObservationSources.AiSuggested || n.Confirmed)
                    && (n.ObservedOn > o.ObservedOn
                        || (n.ObservedOn == o.ObservedOn && (n.CreatedAt > o.CreatedAt
                            || (n.CreatedAt == o.CreatedAt && n.Id > o.Id)))))
            join t in db.TraitDefinitions.AsNoTracking() on new { o.ProjectId, o.TraitId } equals new { t.ProjectId, TraitId = t.Id }
            where !t.IsArchived
            join opt in db.TraitOptions.AsNoTracking() on o.OptionId equals (int?)opt.Id into options
            from opt in options.DefaultIfEmpty()
            select new { Observation = o, t.DisplayOrder, OptionLabel = opt.Label }).ToListAsync();

        foreach (var group in rows.GroupBy(r => r.Observation.PlantId))
        {
            result[group.Key] = group
                .OrderBy(r => r.DisplayOrder).ThenBy(r => r.Observation.TraitId)
                .Select(r => new LatestValueDto
                {
                    TraitId = r.Observation.TraitId,
                    ObservationId = r.Observation.Id,
                    Value = TraitValueRules.ValueOf(r.Observation),
                    OptionId = r.Observation.OptionId,
                    OptionLabel = r.OptionLabel,
                    ObservedOn = r.Observation.ObservedOn,
                    Source = r.Observation.Source,
                    Confirmed = r.Observation.Confirmed,
                }).ToList();
        }
        return result;
    }

    // The newest observation of every non-archived number, scale, category
    // and boolean trait for the plants of the given populations (text traits
    // never count toward stability), grouped by population: one query for the
    // project, whatever the number of plants.
    public static async Task<Dictionary<int, List<PlantTraits>>> LoadForStabilityAsync(
        AppDbContext db, string projectId, IReadOnlyCollection<int>? populationIds)
    {
        var plants = db.ProjectItems.AsNoTracking().Where(i => i.ProjectId == projectId && !i.Population.Line.IsFounders);
        if (populationIds is not null) plants = plants.Where(i => populationIds.Contains(i.PopulationId));

        var rows = await (
            from o in db.PlantObservations.AsNoTracking()
            where o.ProjectId == projectId
                && (o.Source != ObservationSources.AiSuggested || o.Confirmed)
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId
                    && (n.Source != ObservationSources.AiSuggested || n.Confirmed)
                    && (n.ObservedOn > o.ObservedOn
                        || (n.ObservedOn == o.ObservedOn && (n.CreatedAt > o.CreatedAt
                            || (n.CreatedAt == o.CreatedAt && n.Id > o.Id)))))
            join t in db.TraitDefinitions.AsNoTracking() on new { o.ProjectId, o.TraitId } equals new { t.ProjectId, TraitId = t.Id }
            where !t.IsArchived && t.Type != TraitTypes.Text
            join i in plants on new { o.ProjectId, o.PlantId } equals new { i.ProjectId, PlantId = i.PlantId }
            select new { i.PopulationId, o.PlantId, o.TraitId, o.NumericValue, o.BoolValue, o.OptionId }).ToListAsync();

        // Every plant counts toward its generation, valued or not.
        var plantRows = await plants.Select(i => new { i.PopulationId, i.PlantId }).ToListAsync();
        var valuesByPlant = rows.ToLookup(r => r.PlantId);

        return plantRows
            .GroupBy(p => p.PopulationId)
            .ToDictionary(
                g => g.Key,
                g => g.Select(p => new PlantTraits(valuesByPlant[p.PlantId].Select(r =>
                    r.NumericValue is { } n ? TraitValue.OfNumber(r.TraitId, (double)n)
                    : r.OptionId is { } opt ? TraitValue.OfCategory(r.TraitId, opt.ToString(System.Globalization.CultureInfo.InvariantCulture))
                    : TraitValue.OfCategory(r.TraitId, r.BoolValue == true ? "true" : "false")).ToList())).ToList());
    }
}
