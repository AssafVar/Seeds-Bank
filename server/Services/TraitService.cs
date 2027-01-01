using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services;

public class TraitService : ITraitService
{
    private readonly AppDbContext _db;

    public TraitService(AppDbContext db)
    {
        _db = db;
    }

    // ---- reads ----

    public async Task<List<TraitDto>> GetTraitsAsync(string projectId, bool includeArchived)
    {
        var traits = await _db.TraitDefinitions.AsNoTracking()
            .Include(t => t.Options)
            .Where(t => t.ProjectId == projectId && (includeArchived || !t.IsArchived))
            .ToListAsync();
        var counts = await CountsAsync(projectId, null);
        return traits
            .OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id)
            .Select(t => ToDto(t, counts.GetValueOrDefault(t.Id)))
            .ToList();
    }

    public async Task<TraitDto?> GetTraitAsync(string projectId, int traitId)
    {
        var trait = await _db.TraitDefinitions.AsNoTracking()
            .Include(t => t.Options)
            .FirstOrDefaultAsync(t => t.ProjectId == projectId && t.Id == traitId);
        if (trait is null) return null;
        return ToDto(trait, (await CountsAsync(projectId, traitId)).GetValueOrDefault(traitId));
    }

    // ---- create ----

    public async Task<TraitDto> CreateAsync(string projectId, CreateTraitRequest request)
    {
        var name = TraitValueRules.ValidateName(request.Name);
        var type = TraitValueRules.ValidateType(request.Type);
        var unit = TraitValueRules.ValidateUnit(type, request.Unit);
        var (min, max) = TraitValueRules.ValidateRange(type, request.Min, request.Max);
        var direction = TraitValueRules.ValidateDirection(type, request.Direction);
        var labels = TraitValueRules.ValidateOptionLabels(type, (IReadOnlyList<string?>?)request.Options ?? Array.Empty<string?>());
        TraitValueRules.ValidateAiSuggest(type, request.AiSuggest);
        var howToJudge = TraitValueRules.ValidateAiText(request.AiHowToJudge, "aiHowToJudge");
        if (request.AiOptionNotes is { } sentNotes && sentNotes.Count != labels.Count)
        {
            throw new PedigreeException("aiOptionNotes", PedigreeCodes.InvalidInput, "Send one note for each option, in the same order.");
        }
        var notes = labels.Select((_, i) => TraitValueRules.ValidateAiText(request.AiOptionNotes?[i], $"aiOptionNotes[{i}]")).ToList();

        var created = await ServiceWrites.RunAsync(_db, 1, NameTaken, async () =>
        {
            var existing = await _db.TraitDefinitions.AsNoTracking()
                .Where(t => t.ProjectId == projectId)
                .Select(t => new { t.Name, t.DisplayOrder })
                .ToListAsync();
            if (existing.Count >= TraitValueRules.MaxTraitsPerProject)
            {
                throw new PedigreeException(null, PedigreeCodes.TooManyTraits, "A project has at most 100 traits.");
            }
            if (existing.Any(t => string.Equals(t.Name, name, StringComparison.OrdinalIgnoreCase))) throw NameTaken();

            var trait = new TraitDefinition
            {
                ProjectId = projectId,
                Name = name,
                Type = type,
                Unit = unit,
                MinValue = min,
                MaxValue = max,
                Direction = direction,
                DisplayOrder = request.DisplayOrder ?? (existing.Count == 0 ? 10 : existing.Max(t => t.DisplayOrder) + 10),
                CreatedAt = DateTime.UtcNow,
                AiSuggest = request.AiSuggest,
                AiLessReliable = request.AiLessReliable,
                AiHowToJudge = howToJudge,
                Options = labels.Select((label, i) => new TraitOption { Label = label, Position = i + 1, AiNote = notes[i] }).ToList(),
            };
            _db.TraitDefinitions.Add(trait);
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            await _db.SaveChangesAsync();
            return trait.Id;
        });

        return (await GetTraitAsync(projectId, created))!;
    }

    // ---- AI proposals (step 9, S4) ----

    public Task<TraitDto> CreateFromProposalAsync(string projectId, ProposalTraitSpec spec) =>
        CreateAsync(projectId, new CreateTraitRequest
        {
            Name = spec.Name,
            Type = spec.Type,
            Options = spec.Options.Select(o => o.Label).ToList(),
            AiSuggest = true,
            AiLessReliable = spec.LessReliable,
            AiHowToJudge = spec.HowToJudge,
            AiOptionNotes = spec.Options.Select(o => o.Note).ToList(),
        });

    public async Task<TraitDto?> AdoptForAiAsync(string projectId, int traitId, ProposalTraitSpec spec)
    {
        var trait = await _db.TraitDefinitions.Include(t => t.Options)
            .FirstOrDefaultAsync(t => t.ProjectId == projectId && t.Id == traitId);
        if (trait is null) return null;

        if (trait.IsArchived)
        {
            throw PedigreeException.Conflict("existingTraitId", PedigreeCodes.TraitArchived, "That trait is archived.");
        }
        if (trait.Type != spec.Type)
        {
            throw new PedigreeException("existingTraitId", PedigreeCodes.InvalidInput, "That trait is of another type.");
        }
        TraitValueRules.ValidateAiSuggest(trait.Type, true);
        var howToJudge = TraitValueRules.ValidateAiText(spec.HowToJudge, "howToJudge");
        var notes = spec.Options.Select((o, i) => TraitValueRules.ValidateAiText(o.Note, $"options[{i}].note")).ToList();

        var current = trait.Options.OrderBy(o => o.Position).ThenBy(o => o.Id).ToList();
        var sameOptions = TraitValueRules.SameOptions(trait.Type, current.Select(o => o.Label).ToList(), spec.Options.Select(o => o.Label).ToList());
        if (!sameOptions)
        {
            throw new PedigreeException("existingTraitId", PedigreeCodes.InvalidOption, "That trait has other options.");
        }

        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            trait.AiSuggest = true;
            // The server's rule can make a trait less reliable, never more: a flag the breeder set stays.
            trait.AiLessReliable |= spec.LessReliable;
            if (string.IsNullOrWhiteSpace(trait.AiHowToJudge)) trait.AiHowToJudge = howToJudge;
            for (var i = 0; i < spec.Options.Count; i++)
            {
                var option = current.First(o => string.Equals(o.Label, spec.Options[i].Label.Trim(), StringComparison.OrdinalIgnoreCase));
                if (string.IsNullOrWhiteSpace(option.AiNote)) option.AiNote = notes[i];
            }
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            await _db.SaveChangesAsync();
            return true;
        });
        return await GetTraitAsync(projectId, traitId);
    }

    // ---- update ----

    public async Task<TraitDto?> UpdateAsync(string projectId, int traitId, UpdateTraitRequest request)
    {
        if (request.Options is { } listed && listed.Any(o => o is null))
        {
            throw new PedigreeException("options", PedigreeCodes.InvalidInput, "Every option needs a label.");
        }

        var trait = await _db.TraitDefinitions
            .Include(t => t.Options)
            .FirstOrDefaultAsync(t => t.ProjectId == projectId && t.Id == traitId);
        if (trait is null) return null;

        var name = TraitValueRules.ValidateName(request.Name);
        var unit = TraitValueRules.ValidateUnit(trait.Type, request.Unit);
        var (min, max) = TraitValueRules.ValidateRange(trait.Type, request.Min, request.Max);
        var direction = TraitValueRules.ValidateDirection(trait.Type, request.Direction);
        var plan = PlanOptions(trait, request.Options);
        if (request.AiSuggest is { } suggest) TraitValueRules.ValidateAiSuggest(trait.Type, suggest);
        var howToJudge = request.AiHowToJudge is null ? trait.AiHowToJudge : TraitValueRules.ValidateAiText(request.AiHowToJudge, "aiHowToJudge");

        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            // Names compare case-insensitively (citext in the database); the
            // project's few names are compared here so every provider agrees.
            var others = await _db.TraitDefinitions.AsNoTracking()
                .Where(t => t.ProjectId == projectId && t.Id != traitId)
                .Select(t => t.Name)
                .ToListAsync();
            if (others.Any(n => string.Equals(n, name, StringComparison.OrdinalIgnoreCase))) throw NameTaken();

            if (plan is not null && plan.Removed.Count > 0)
            {
                var removedIds = plan.Removed.Select(o => o.Id).ToList();
                if (await _db.PlantObservations.AnyAsync(o => o.ProjectId == projectId && o.TraitId == traitId
                        && o.OptionId != null && removedIds.Contains(o.OptionId.Value)))
                {
                    throw PedigreeException.Conflict("options", PedigreeCodes.OptionInUse,
                        "An option that observations use cannot be removed.");
                }
            }

            // An option that is the wanted value or a limit is never removed
            // silently: the breeder changes the target first.
            if (plan is not null && plan.Removed.Any(o => o.Id == trait.DesiredOptionId || o.Id == trait.CutOptionId))
            {
                throw PedigreeException.Conflict("options", PedigreeCodes.OptionInUse,
                    "That option is a target or limit. Change the target first.");
            }

            var now = DateTime.UtcNow;
            // A direction flip or a restore changes how plants rank, so it counts
            // as a target change for "New data since you decided".
            var rankingInputChanged = trait.Direction != direction
                || (request.Archived is { } restoring && trait.IsArchived && !restoring);

            trait.Name = name;
            trait.Unit = unit;
            trait.MinValue = min;
            trait.MaxValue = max;
            trait.Direction = direction;
            if (request.AiSuggest is { } aiSuggest) trait.AiSuggest = aiSuggest;
            if (request.AiLessReliable is { } lessReliable) trait.AiLessReliable = lessReliable;
            trait.AiHowToJudge = howToJudge;
            if (request.DisplayOrder is { } order) trait.DisplayOrder = order;
            if (request.Archived is { } archived) trait.IsArchived = archived;
            if (rankingInputChanged) trait.TargetsUpdatedAt = now;
            await ServiceWrites.TouchProjectAsync(_db, projectId, now);

            if (plan is null)
            {
                await _db.SaveChangesAsync();
                return true;
            }

            // Two unique labels can swap or shift in one request (A to B and B
            // to A); the unique index would refuse the half-done state, so those
            // go through two saves in one transaction.
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            if (plan.NeedsTwoSteps)
            {
                _db.TraitOptions.RemoveRange(plan.Removed);
                foreach (var change in plan.Changes) change.Option.Label = "\u0001" + change.Option.Id;
                await _db.SaveChangesAsync();
                foreach (var change in plan.Changes) change.Option.Label = change.Label;
            }
            else
            {
                _db.TraitOptions.RemoveRange(plan.Removed);
                foreach (var change in plan.Changes) change.Option.Label = change.Label;
            }
            foreach (var change in plan.Changes) change.Option.Position = change.Position;
            foreach (var (option, note) in plan.NoteChanges) option.AiNote = note;
            foreach (var add in plan.Added) trait.Options.Add(new TraitOption { Label = add.Label, Position = add.Position, AiNote = add.Note });
            await _db.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
            return true;
        });

        return await GetTraitAsync(projectId, traitId);
    }

    // ---- selection targets ----

    public async Task<TraitDto?> SetTargetAsync(string projectId, int traitId, TraitTargetRequest request)
    {
        var trait = await _db.TraitDefinitions
            .Include(t => t.Options)
            .FirstOrDefaultAsync(t => t.ProjectId == projectId && t.Id == traitId);
        if (trait is null) return null;

        var target = TraitValueRules.ValidateTarget(trait, request);

        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            var now = DateTime.UtcNow;
            trait.Weight = target.Weight;
            trait.DesiredOptionId = target.DesiredOptionId;
            trait.CutMin = target.CutMin;
            trait.CutMax = target.CutMax;
            trait.CutOptionId = target.CutOptionId;
            trait.CutBool = target.CutBool;
            trait.TargetsUpdatedAt = now;
            await ServiceWrites.TouchProjectAsync(_db, projectId, now);
            await _db.SaveChangesAsync();
            return true;
        });

        return await GetTraitAsync(projectId, traitId);
    }

    private sealed record OptionChange(TraitOption Option, string Label, int Position);
    private sealed record OptionAdd(string Label, int Position, string? Note);

    private sealed class OptionPlan
    {
        public List<OptionChange> Changes { get; } = new();
        public List<OptionAdd> Added { get; } = new();
        public List<(TraitOption Option, string? Note)> NoteChanges { get; } = new();
        public List<TraitOption> Removed { get; } = new();
        public bool NeedsTwoSteps { get; set; }
    }

    // Validates the new option list against the trait's current options and
    // works out what to relabel, add and remove. Null request: leave as is.
    private static OptionPlan? PlanOptions(TraitDefinition trait, List<TraitOptionRequest>? requested)
    {
        if (requested is null) return null;

        var labels = TraitValueRules.ValidateOptionLabels(trait.Type, requested.Select(o => o.Label).ToList());
        var current = trait.Options.ToDictionary(o => o.Id);
        var keptIds = new HashSet<int>();
        foreach (var option in requested)
        {
            if (option.Id is null) continue;
            if (!current.ContainsKey(option.Id.Value))
            {
                throw new PedigreeException("options", PedigreeCodes.InvalidOption, "That option does not belong to this trait.");
            }
            if (!keptIds.Add(option.Id.Value))
            {
                throw new PedigreeException("options", PedigreeCodes.InvalidInput, "An option is listed twice.");
            }
        }

        var plan = new OptionPlan();
        plan.Removed.AddRange(trait.Options.Where(o => !keptIds.Contains(o.Id)));
        for (var i = 0; i < requested.Count; i++)
        {
            if (requested[i].Id is { } id)
            {
                var option = current[id];
                if (option.Label != labels[i] || option.Position != i + 1) plan.Changes.Add(new OptionChange(option, labels[i], i + 1));
                // A note left out keeps the current one; an empty one clears it.
                if (requested[i].AiNote is { } sent)
                {
                    var note = TraitValueRules.ValidateAiText(sent, $"options[{i}].aiNote");
                    if (note != option.AiNote) plan.NoteChanges.Add((option, note));
                }
            }
            else
            {
                plan.Added.Add(new OptionAdd(labels[i], i + 1, TraitValueRules.ValidateAiText(requested[i].AiNote, $"options[{i}].aiNote")));
            }
        }

        // Labels held now by an option that is changing or going away.
        var held = plan.Removed.Concat(plan.Changes.Where(c => !string.Equals(c.Option.Label, c.Label, StringComparison.Ordinal)).Select(c => c.Option))
            .ToDictionary(o => o.Label, o => o.Id, StringComparer.OrdinalIgnoreCase);
        var targets = plan.Changes.Select(c => (c.Label, Owner: (int?)c.Option.Id)).Concat(plan.Added.Select(a => (a.Label, Owner: (int?)null)));
        plan.NeedsTwoSteps = targets.Any(t => held.TryGetValue(t.Label, out var owner) && owner != t.Owner);
        return plan;
    }

    // ---- delete ----

    public async Task<DeleteTraitResult> DeleteAsync(string projectId, int traitId, bool confirm)
    {
        var trait = await _db.TraitDefinitions.FirstOrDefaultAsync(t => t.ProjectId == projectId && t.Id == traitId);
        if (trait is null) return new DeleteTraitResult(DeleteTraitStatus.NotFound, 0);

        var count = await _db.PlantObservations.CountAsync(o => o.ProjectId == projectId && o.TraitId == traitId);
        if (count > 0 && !confirm) return new DeleteTraitResult(DeleteTraitStatus.HasObservations, count);

        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            // The database cascades the observations and the options. Only the
            // in-memory provider (tests) has no cascade for untracked rows.
            if (!_db.Database.IsRelational())
            {
                _db.PlantObservations.RemoveRange(_db.PlantObservations.Where(o => o.ProjectId == projectId && o.TraitId == traitId));
                _db.TraitOptions.RemoveRange(_db.TraitOptions.Where(o => o.TraitId == traitId));
                // The database clears a photo's trait link (ON DELETE SET NULL (trait_id)) and keeps the photo.
                foreach (var photo in _db.PlantPhotos.Where(p => p.ProjectId == projectId && p.TraitId == traitId)) photo.TraitId = null;
            }
            _db.TraitDefinitions.Remove(trait);
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            await _db.SaveChangesAsync();
            return true;
        });

        return new DeleteTraitResult(DeleteTraitStatus.Deleted, count);
    }

    // ---- helpers ----

    private static PedigreeException NameTaken() =>
        PedigreeException.Conflict("name", PedigreeCodes.NameTaken, "This project already has a trait with that name.");

    // Observation counts per trait: one grouped query.
    private async Task<Dictionary<int, int>> CountsAsync(string projectId, int? traitId) =>
        await _db.PlantObservations.AsNoTracking()
            .Where(o => o.ProjectId == projectId && (traitId == null || o.TraitId == traitId))
            .GroupBy(o => o.TraitId)
            .Select(g => new { TraitId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.TraitId, x => x.Count);

    private static TraitDto ToDto(TraitDefinition t, int observationCount) => new()
    {
        Id = t.Id,
        Name = t.Name,
        Type = t.Type,
        Unit = t.Unit,
        Min = t.MinValue is { } lo ? TraitValueRules.Normalize(lo) : null,
        Max = t.MaxValue is { } hi ? TraitValueRules.Normalize(hi) : null,
        Direction = t.Direction,
        DisplayOrder = t.DisplayOrder,
        Archived = t.IsArchived,
        Options = t.Options.OrderBy(o => o.Position).ThenBy(o => o.Id)
            .Select(o => new TraitOptionDto { Id = o.Id, Label = o.Label, Position = o.Position, AiNote = o.AiNote }).ToList(),
        ObservationCount = observationCount,
        AiSuggest = t.AiSuggest,
        AiLessReliable = t.AiLessReliable,
        AiHowToJudge = t.AiHowToJudge,
        Target = new TraitTargetDto
        {
            Weight = t.Weight,
            DesiredOptionId = t.DesiredOptionId,
            CutMin = t.CutMin is { } cutLo ? TraitValueRules.Normalize(cutLo) : null,
            CutMax = t.CutMax is { } cutHi ? TraitValueRules.Normalize(cutHi) : null,
            CutOptionId = t.CutOptionId,
            CutBool = t.CutBool,
            UpdatedAt = t.TargetsUpdatedAt,
        },
    };
}
