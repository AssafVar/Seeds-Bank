using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services.Ai;

// Step 9, S4: population runs. A proposal run looks at a sample of the population and drafts traits; approving the
// draft makes real traits and queues the score run in ONE transaction; scoring can also be started on its own with
// traits the project already has.
public partial class AiRunService
{
    // ---- start a proposal ----

    public async Task<AiRunDto?> StartProposalAsync(string userId, string projectId, int populationId, bool notifyByEmail, CancellationToken ct)
    {
        EnsureEnabled();
        if (await new ProjectScope(_db, projectId).FindPopulationAsync(populationId) is null) return null;
        await EnsureConsentAsync(userId, ct);

        var withPhotos = await PlantsWithPhotosAsync(projectId, populationId, ct);
        if (withPhotos.Count == 0)
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.NoPhotos, "None of the plants in this population has a photo yet. Add some first.");
        }
        var sample = AiProposalRules.PickSample(withPhotos.Select(p => (p.PlantId, p.Tag)), _options.ProposeSampleSize);

        var now = Now;
        var run = new AiRun
        {
            Id = Guid.NewGuid(),
            ProjectId = projectId,
            PopulationId = populationId,
            UserId = userId,
            Kind = AiRunKinds.Propose,
            Status = AiRunStatuses.Queued,
            TraitIds = [],
            TotalItems = sample.Count,
            QueuedAt = now,
            NotifyEmail = notifyByEmail,
            Model = ModelName(),
            PromptVersion = 1,
        };

        await using var tx = _db.Database.IsNpgsql() ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (tx is not null)
        {
            await LockUserAsync(userId, ct);
            await EnsureConsentAsync(userId, ct);
        }
        await EnsureNoActivePopulationRunAsync(projectId, populationId, ct);

        var today = AiRunQueue.DayStart(now);
        if (await _db.AiRuns.CountAsync(r => r.UserId == userId && r.Kind == AiRunKinds.Propose && r.QueuedAt >= today, ct) >= _options.DailyProposeRunsPerUser)
        {
            throw new PedigreeException(null, PedigreeCodes.DailyProposeLimit, "You have started as many proposals as are allowed today. Try again tomorrow.", 429)
            {
                RetryAfterSeconds = (int)Math.Max(1, (AiRunQueue.NextReset(now) - now).TotalSeconds),
            };
        }
        await EnsureRoomAsync(userId, sample.Count, plantRun: false, ct);
        await PauseIfCapReachedAsync(run, userId, now, ct);

        // A new proposal replaces the drafts of this population that still wait for approval (same transaction).
        var older = await _db.AiRuns.Where(r => r.ProjectId == projectId && r.PopulationId == populationId
            && r.Kind == AiRunKinds.Propose && r.Status == AiRunStatuses.AwaitingApproval).ToListAsync(ct);
        foreach (var o in older)
        {
            o.Status = AiRunStatuses.Cancelled;
            o.CancelRequested = true;
            o.ProposalJson = null;
            o.FinishedAt = now;
        }
        await AiRunQueue.ClearDescriptionsAsync(_db, older.Select(o => o.Id).ToList(), ct);

        _db.AiRuns.Add(run);
        foreach (var plantId in sample)
        {
            _db.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = projectId, PlantId = plantId, Status = AiItemStatuses.Pending });
        }
        await SaveRunAsync(tx, ct);
        return await ToDtoAsync(run, null, ct);
    }

    // ---- score a population with traits that exist ----

    public async Task<AiRunDto?> StartScoringAsync(string userId, string projectId, int populationId, StartScoringRequest request, CancellationToken ct)
    {
        EnsureEnabled();
        if (await new ProjectScope(_db, projectId).FindPopulationAsync(populationId) is null) return null;
        await EnsureConsentAsync(userId, ct);
        var traits = await ResolveTraitsAsync(projectId, request.TraitIds, ct);

        await using var tx = _db.Database.IsNpgsql() ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (tx is not null)
        {
            await LockUserAsync(userId, ct);
            await EnsureConsentAsync(userId, ct);
        }
        var plan = await PlanScoreRunAsync(userId, projectId, populationId, ct);
        var run = AddScoreRun(plan, userId, projectId, populationId, traits.Select(t => t.Id).ToList(), request.NotifyByEmail);
        await PauseIfCapReachedAsync(run, userId, Now, ct);
        await SaveRunAsync(tx, ct);
        return await ToDtoAsync(run, null, ct);
    }

    // ---- approve ----

    public async Task<ApproveProposalResponse?> ApproveProposalAsync(
        string userId, string projectId, Guid runId, ApproveProposalRequest request, CancellationToken ct)
    {
        EnsureEnabled();
        var run = await _db.AiRuns.AsNoTracking()
            .FirstOrDefaultAsync(r => r.ProjectId == projectId && r.Id == runId && r.Kind == AiRunKinds.Propose, ct);
        if (run is null || run.PopulationId is not { } populationId) return null;
        await EnsureConsentAsync(userId, ct);
        if (run.Status != AiRunStatuses.AwaitingApproval) throw NotAwaiting();

        // Everything in the body is checked again here. The stored proposal only says which keys exist and what kind
        // each is (so the server, not the client, decides "less reliable").
        var stored = ProposalJson.Read(run.ProposalJson) ?? throw NotAwaiting();
        var specs = ValidateApproval(request, stored);

        var relational = _db.Database.IsRelational();
        await using var tx = relational ? await _db.Database.BeginTransactionAsync(ct) : null;
        if (_db.Database.IsNpgsql())
        {
            await LockUserAsync(userId, ct);
            await EnsureConsentAsync(userId, ct);
        }

        // The claim. A conditional update: of two requests that race, one moves the run from awaiting_approval to
        // approved, the other waits for that transaction and then finds no row to move (409). A request whose
        // transaction rolls back (a name clash) releases the run, so a retry can still approve.
        async Task ClaimAsync()
        {
            if (relational)
            {
                var rows = await _db.AiRuns.Where(r => r.Id == runId && r.ProjectId == projectId && r.Status == AiRunStatuses.AwaitingApproval)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(r => r.Status, AiRunStatuses.Approved)
                        .SetProperty(r => r.ProposalJson, (string?)null), ct);
                if (rows == 0) throw NotAwaiting();
                return;
            }
            var tracked = await _db.AiRuns.FirstAsync(r => r.Id == runId, ct);
            if (tracked.Status != AiRunStatuses.AwaitingApproval) throw NotAwaiting();
            tracked.Status = AiRunStatuses.Approved;
            tracked.ProposalJson = null;
        }

        // Everything that can refuse is checked before the first trait is written, so a refusal leaves nothing behind
        // on any database; on Postgres the transaction is the backstop for what a race changes in between. With a
        // transaction the claim comes first (a second approval then answers "not awaiting", never a name clash it
        // caused); without one (the in-memory test database) the checks come first, so a refusal does not consume
        // the proposal.
        if (relational) await ClaimAsync();
        await PrecheckTraitsAsync(projectId, specs, ct);
        var plan = await PlanScoreRunAsync(userId, projectId, populationId, ct);
        if (!relational) await ClaimAsync();

        // The traits. Each one goes through the same service and validators as a trait made by hand; a name that is
        // already taken stops everything (nothing is committed).
        var traitIds = new List<int>();
        for (var i = 0; i < specs.Count; i++)
        {
            var (spec, existingId) = specs[i];
            TraitDto? dto;
            try
            {
                dto = existingId is { } id
                    ? await _traits.AdoptForAiAsync(projectId, id, spec) ?? throw new PedigreeException($"traits[{i}].existingTraitId", PedigreeCodes.TraitNotFound, "That trait is not in this project.", 404)
                    : await _traits.CreateFromProposalAsync(projectId, spec);
            }
            catch (PedigreeException ex) when (ex.Code == PedigreeCodes.NameTaken)
            {
                throw PedigreeException.Conflict($"traits[{i}].name", PedigreeCodes.NameTaken, $"This project already has a trait named \"{spec.Name}\".");
            }
            traitIds.Add(dto.Id);
        }

        var score = AddScoreRun(plan, userId, projectId, populationId, traitIds, request.NotifyByEmail);
        await PauseIfCapReachedAsync(score, userId, Now, ct);
        await SaveRunAsync(tx, ct);
        return new ApproveProposalResponse { ScoreRun = await ToDtoAsync(score, null, ct), TraitIds = traitIds };
    }

    private static PedigreeException NotAwaiting() =>
        PedigreeException.Conflict(null, PedigreeCodes.NotAwaitingApproval, "This proposal is not waiting for approval any more.");

    // Pure checks of the body against the stored proposal. 400s name the field; nothing is written.
    private static List<(ProposalTraitSpec Spec, int? ExistingId)> ValidateApproval(ApproveProposalRequest request, AiProposal stored)
    {
        var storedByKey = stored.Traits.ToDictionary(t => t.Key, StringComparer.Ordinal);
        var result = new List<(ProposalTraitSpec, int?)>();
        var keys = new HashSet<string>(StringComparer.Ordinal);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var existingIds = new HashSet<int>();
        var list = request.Traits ?? [];
        if (list.Count == 0 || list.Count > AiProposalRules.MaxTraits)
        {
            throw new PedigreeException("traits", PedigreeCodes.InvalidInput, $"Approve between 1 and {AiProposalRules.MaxTraits} traits.");
        }

        for (var i = 0; i < list.Count; i++)
        {
            var field = $"traits[{i}]";
            var t = list[i] ?? throw new PedigreeException(field, PedigreeCodes.InvalidInput, "A trait is missing.");

            if (!storedByKey.TryGetValue(t.Key ?? "", out var original) || !keys.Add(t.Key!))
            {
                throw new PedigreeException(field + ".key", PedigreeCodes.InvalidInput, "That trait is not in the proposal, or is listed twice.");
            }

            try
            {
                var name = TraitValueRules.ValidateName(t.Name);
                var type = TraitValueRules.ValidateType(t.Type);
                // A photo cannot give a number or free text: refused before anything else about the type.
                TraitValueRules.ValidateAiSuggest(type, true);
                if (type != original.Type)
                {
                    throw new PedigreeException("type", PedigreeCodes.InvalidInput, "The type of a proposed trait cannot be changed.");
                }
                if (!names.Add(name))
                {
                    throw new PedigreeException("name", PedigreeCodes.InvalidInput, "Two traits have the same name.");
                }
                var options = (t.Options ?? []).ToList();
                if (options.Any(o => o is null)) throw new PedigreeException("options", PedigreeCodes.InvalidInput, "Every option needs a label.");
                var labels = TraitValueRules.ValidateOptionLabels(type, options.Select(o => o!.Label).ToList());
                var notes = options.Select((o, n) => TraitValueRules.ValidateAiText(o!.Note, $"options[{n}].note")).ToList();
                var howToJudge = TraitValueRules.ValidateAiText(t.HowToJudge, "howToJudge");

                // The notes and hints feed the scoring prompts, and names and labels are shown as they are: no markup
                // or web addresses in any of them, even when the breeder (or a pasted draft) put them there.
                if (AiProposalRules.HasUrlOrMarkup(name)) throw new PedigreeException("name", PedigreeCodes.InvalidInput, "A name cannot hold markup or a web address.");
                if (howToJudge is not null && AiProposalRules.HasUrlOrMarkup(howToJudge)) throw new PedigreeException("howToJudge", PedigreeCodes.InvalidInput, "A hint cannot hold markup or a web address.");
                for (var n = 0; n < labels.Count; n++)
                {
                    if (AiProposalRules.HasUrlOrMarkup(labels[n])) throw new PedigreeException($"options[{n}].label", PedigreeCodes.InvalidInput, "An option cannot hold markup or a web address.");
                    if (notes[n] is not null && AiProposalRules.HasUrlOrMarkup(notes[n]!)) throw new PedigreeException($"options[{n}].note", PedigreeCodes.InvalidInput, "A note cannot hold markup or a web address.");
                }

                // Less reliable follows the stored kind (fruit, leaf, plant), whatever the client or the model says.
                var spec = new ProposalTraitSpec(name, type, howToJudge, AiProposalKinds.LessReliable(original.Kind),
                    labels.Select((l, n) => (l, notes[n])).ToList());
                if (t.ExistingTraitId is { } existingId && !existingIds.Add(existingId))
                {
                    throw new PedigreeException("existingTraitId", PedigreeCodes.InvalidInput, "A trait can be reused only once.");
                }
                result.Add((spec, t.ExistingTraitId));
            }
            catch (PedigreeException ex) when (ex.Field is not null && !ex.Field.StartsWith("traits[", StringComparison.Ordinal))
            {
                throw new PedigreeException($"{field}.{ex.Field}", ex.Code, ex.Message, ex.StatusCode);
            }
        }
        return result;
    }

    // ---- shared by approve and scoring ----

    private sealed record PlantRow(string PlantId, string Tag, bool HasPhoto);

    // The plants of the run, and how many of those with a photo join the queue now (the rest are held).
    private sealed record ScorePlan(List<PlantRow> Plants, int QueueNow);

    // The checks that refuse a population score run, and the plants it will cover. Writes nothing.
    private async Task<ScorePlan> PlanScoreRunAsync(string userId, string projectId, int populationId, CancellationToken ct)
    {
        var plants = await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.PopulationId == populationId)
            .Select(i => new PlantRow(i.PlantId, i.Tag, _db.PlantPhotos.Any(p => p.ProjectId == i.ProjectId && p.PlantId == i.PlantId)))
            .ToListAsync(ct);
        var withPhotos = plants.Count(p => p.HasPhoto);
        if (withPhotos == 0)
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.NoPhotos, "None of the plants in this population has a photo yet. Add some first.");
        }
        await EnsureNoActivePopulationRunAsync(projectId, populationId, ct);
        return new ScorePlan(plants, Math.Min(withPhotos, await QueueRoomForNewRunAsync(userId, ct)));
    }

    // How many plants a new population run may put in the queue right now. A big run is never refused for size: what
    // does not fit is held and joins the queue as room frees up. A user who already has plants held (an earlier run
    // is still waiting for room) gets 0: the new run goes in line behind it, so nobody starves.
    private async Task<int> QueueRoomForNewRunAsync(string userId, CancellationToken ct)
    {
        if (await _db.AiRunItems.AnyAsync(i => i.Status == AiItemStatuses.Held
                && _db.AiRuns.Any(r => r.Id == i.RunId && r.UserId == userId && AiRunStatuses.Active.Contains(r.Status)), ct))
        {
            return 0;
        }
        var room = Math.Min(
            _options.MaxQueuedPlantsPerUser - await AiRunQueue.QueuedForUserAsync(_db, userId, ct),
            _options.MaxQueuedPlants - await AiRunQueue.QueuedSiteAsync(_db, ct));
        return Math.Max(0, room);
    }

    // Adds (does not save) the score run over every plant of the population: plants with a photo wait for the AI,
    // plants without one are listed as skipped from the start.
    private AiRun AddScoreRun(ScorePlan plan, string userId, string projectId, int populationId, IReadOnlyList<int> traitIds, bool notify)
    {
        var now = Now;
        var plants = plan.Plants;
        var run = new AiRun
        {
            Id = Guid.NewGuid(),
            ProjectId = projectId,
            PopulationId = populationId,
            UserId = userId,
            Kind = AiRunKinds.Score,
            Status = AiRunStatuses.Queued,
            TraitIds = traitIds.ToList(),
            TotalItems = plants.Count,
            SkippedItems = plants.Count(p => !p.HasPhoto),
            QueuedAt = now,
            NotifyEmail = notify,
            Model = ModelName(),
            PromptVersion = 1,
        };
        _db.AiRuns.Add(run);
        // Plants with a photo go in by tag, so the held ones are released in that order (items are numbered as added).
        var queued = 0;
        foreach (var plant in plants.Where(p => p.HasPhoto).OrderBy(p => p.Tag, StringComparer.Ordinal).ThenBy(p => p.PlantId, StringComparer.Ordinal))
        {
            _db.AiRunItems.Add(new AiRunItem
            {
                RunId = run.Id, ProjectId = projectId, PlantId = plant.PlantId,
                Status = queued++ < plan.QueueNow ? AiItemStatuses.Pending : AiItemStatuses.Held,
            });
        }
        foreach (var plant in plants.Where(p => !p.HasPhoto))
        {
            _db.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = projectId, PlantId = plant.PlantId, Status = AiItemStatuses.NoPhotos, FinishedAt = now });
        }
        return run;
    }

    // Name clashes, missing or foreign traits to reuse, archived or mismatched ones, and the project's trait cap:
    // everything the trait service would refuse, found before anything is written.
    private async Task PrecheckTraitsAsync(string projectId, IReadOnlyList<(ProposalTraitSpec Spec, int? ExistingId)> specs, CancellationToken ct)
    {
        var all = await _db.TraitDefinitions.AsNoTracking().Include(t => t.Options).Where(t => t.ProjectId == projectId).ToListAsync(ct);
        var taken = all.Select(t => t.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < specs.Count; i++)
        {
            var (spec, existingId) = specs[i];
            if (existingId is { } id)
            {
                var existing = all.FirstOrDefault(t => t.Id == id)
                    ?? throw new PedigreeException($"traits[{i}].existingTraitId", PedigreeCodes.TraitNotFound, "That trait is not in this project.", 404);
                if (existing.IsArchived) throw PedigreeException.Conflict($"traits[{i}].existingTraitId", PedigreeCodes.TraitArchived, "That trait is archived.");
                if (existing.Type != spec.Type) throw new PedigreeException($"traits[{i}].existingTraitId", PedigreeCodes.InvalidInput, "That trait is of another type.");
                if (!TraitValueRules.SameOptions(existing.Type, existing.Options.OrderBy(o => o.Position).ThenBy(o => o.Id).Select(o => o.Label).ToList(), spec.Options.Select(o => o.Label).ToList()))
                {
                    throw new PedigreeException($"traits[{i}].existingTraitId", PedigreeCodes.InvalidOption, "That trait has other options.");
                }
            }
            else if (!taken.Add(spec.Name))
            {
                throw PedigreeException.Conflict($"traits[{i}].name", PedigreeCodes.NameTaken, $"This project already has a trait named \"{spec.Name}\".");
            }
        }
        if (all.Count + specs.Count(s => s.ExistingId is null) > TraitValueRules.MaxTraitsPerProject)
        {
            throw new PedigreeException(null, PedigreeCodes.TooManyTraits, "A project has at most 100 traits.");
        }
    }

    private async Task EnsureNoActivePopulationRunAsync(string projectId, int populationId, CancellationToken ct)
    {
        if (await _db.AiRuns.AnyAsync(r => r.ProjectId == projectId && r.PopulationId == populationId
                && (r.Kind == AiRunKinds.Propose || r.Kind == AiRunKinds.Score) && AiRunStatuses.Active.Contains(r.Status), ct))
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.RunActive, "The AI is already working on this population.");
        }
    }

    private async Task SaveRunAsync(Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction? tx, CancellationToken ct)
    {
        try
        {
            await _db.SaveChangesAsync(ct);
            if (tx is not null) await tx.CommitAsync(ct);
        }
        catch (DbUpdateException ex) when (ex.InnerException is Npgsql.PostgresException { SqlState: Npgsql.PostgresErrorCodes.UniqueViolation })
        {
            // The one-active-population-run index: the backstop when two requests raced.
            _db.ChangeTracker.Clear();
            throw PedigreeException.Conflict(null, PedigreeCodes.RunActive, "The AI is already working on this population.");
        }
    }

    private string ModelName() => _options.Model.Trim().Length > 60 ? _options.Model.Trim()[..60] : _options.Model.Trim();

    private async Task<List<(string PlantId, string Tag)>> PlantsWithPhotosAsync(string projectId, int populationId, CancellationToken ct) =>
        (await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.PopulationId == populationId
                && _db.PlantPhotos.Any(p => p.ProjectId == i.ProjectId && p.PlantId == i.PlantId))
            .Select(i => new { i.PlantId, i.Tag })
            .ToListAsync(ct))
        .Select(i => (i.PlantId, i.Tag)).ToList();

    // ---- read ----

    public async Task<bool> PopulationExistsAsync(string projectId, int populationId, CancellationToken ct) =>
        await new ProjectScope(_db, projectId).FindPopulationAsync(populationId) is not null;

    public async Task<AiRunDto?> LatestPopulationRunAsync(string projectId, int populationId, CancellationToken ct)
    {
        var run = await _db.AiRuns.AsNoTracking()
            .Where(r => r.ProjectId == projectId && r.PopulationId == populationId)
            .OrderByDescending(r => r.QueuedAt).ThenByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);
        return run is null ? null : await ToDtoAsync(run, null, ct);
    }

    // The draft, only while the run waits for approval. Example plants are checked against the plants the run really
    // sampled (read again now), so an id that is not in the sample never reaches the client.
    private async Task<JsonElement?> ProposalOfAsync(AiRun run, CancellationToken ct)
    {
        if (run.Kind != AiRunKinds.Propose || run.Status != AiRunStatuses.AwaitingApproval) return null;
        var proposal = ProposalJson.Read(run.ProposalJson);
        if (proposal is null) return null;

        var sampled = (await _db.AiRunItems.AsNoTracking().Where(i => i.RunId == run.Id).Select(i => i.PlantId).ToListAsync(ct)).ToHashSet(StringComparer.Ordinal);
        var checkedTraits = proposal.Traits.Select(t => t with
        {
            Options = t.Options.Select(o => o with { ExamplePlantIds = o.ExamplePlantIds.Where(sampled.Contains).Take(AiProposalRules.MaxExamples).ToList() }).ToList(),
        }).ToList();
        return JsonSerializer.SerializeToElement(proposal with { Traits = checkedTraits }, ProposalJson.Options);
    }
}
