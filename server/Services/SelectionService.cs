using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Services.Selection;

namespace SeedsBank.Server.Services;

public class SelectionService : ISelectionService
{
    public const int DefaultPageSize = 50;
    public const int MaxPageSize = 500;
    public const int MaxBulkItems = 1000;
    private const int WriteAttempts = 3;

    private readonly AppDbContext _db;

    public SelectionService(AppDbContext db)
    {
        _db = db;
    }

    // ---- ranking ----

    public async Task<RankingDto?> GetRankingAsync(string projectId, int populationId, RankingQuery query)
    {
        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return null;

        var list = query.List?.Trim() ?? "ranked";
        var decisionFilter = query.Decision?.Trim() ?? "any";
        var sort = query.Sort?.Trim() ?? "rank";
        if (list is not ("ranked" or "cut")) throw BadFilter("list", "The list is ranked or cut.");
        if (decisionFilter is not ("any" or "undecided" or "review") && !SelectionDecisions.All.Contains(decisionFilter))
            throw BadFilter("decision", "The decision filter is any, keep, maybe, discard, undecided or review.");
        if (sort is not ("rank" or "tag")) throw BadFilter("sort", "Sort by rank or tag.");

        // The targets are read here, from the database; nothing in the request
        // can change them. Archived and text traits never take part.
        var traits = await _db.TraitDefinitions.AsNoTracking()
            .Include(t => t.Options)
            .Where(t => t.ProjectId == projectId && !t.IsArchived && t.Type != TraitTypes.Text
                && (t.Weight > 0 || t.CutMin != null || t.CutMax != null || t.CutOptionId != null || t.CutBool != null))
            .OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id)
            .ToListAsync();
        var traitIds = traits.Select(t => t.Id).ToList();

        var plants = await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.PopulationId == populationId)
            .OrderBy(i => i.Tag)
            .Select(i => new { i.PlantId, i.Tag, i.CreatedAt })
            .ToListAsync();

        var rows = await RankingValues.LoadAsync(_db, projectId, populationId, traitIds);
        var decisions = (await _db.SelectionDecisions.AsNoTracking()
                .Where(d => d.ProjectId == projectId && d.PopulationId == populationId)
                .ToListAsync())
            .ToDictionary(d => d.PlantId, StringComparer.Ordinal);

        // The marker: when did anything that feeds the ranking last change?
        DateTime? lastObservation = traitIds.Count == 0
            ? null
            : await _db.PlantObservations.AsNoTracking()
                .Where(o => o.ProjectId == projectId && o.Confirmed && traitIds.Contains(o.TraitId)
                    && _db.ProjectItems.Any(i => i.ProjectId == o.ProjectId && i.PlantId == o.PlantId && i.PopulationId == populationId))
                .MaxAsync(o => (DateTime?)(o.ConfirmedAt ?? o.CreatedAt));
        // Any target edit on a non-archived, non-text trait counts, so zeroing a
        // weight (which drops the trait out of the ranking) flags decisions too.
        var lastTargets = await _db.TraitDefinitions.AsNoTracking()
            .Where(t => t.ProjectId == projectId && !t.IsArchived && t.Type != TraitTypes.Text)
            .MaxAsync(t => t.TargetsUpdatedAt);
        var lastChange = Latest(lastObservation, lastTargets, plants.Count == 0 ? null : plants.Max(p => p.CreatedAt));

        var specs = traits.Select(t => new TraitSpec(
            t.Id, t.Name, t.Type, t.Direction, t.Weight, t.DesiredOptionId, t.CutMin, t.CutMax, t.CutOptionId, t.CutBool,
            t.Options.OrderBy(o => o.Position).Select(o => new OptionSpec(o.Id, o.Label, o.Position)).ToList())).ToList();
        var byPlant = rows.GroupBy(r => r.PlantId).ToDictionary(
            g => g.Key,
            g => (IReadOnlyDictionary<int, PlantValue>)g.ToDictionary(r => r.TraitId, r => new PlantValue(r.Number, r.Bool, r.OptionId)));
        var empty = new Dictionary<int, PlantValue>();
        var result = RankingCalculator.Calculate(
            specs,
            plants.Select(p => new PlantValues(p.PlantId, p.Tag, byPlant.GetValueOrDefault(p.PlantId) ?? empty)).ToList());

        IEnumerable<PlantOutcome> source = list == "cut"
            ? result.Cut
            : sort == "tag" ? result.InputOrder.Where(o => !o.IsCut) : result.Ranked;
        source = decisionFilter switch
        {
            "any" => source,
            "undecided" => source.Where(o => !decisions.ContainsKey(o.PlantId)),
            "review" => source.Where(o => decisions.TryGetValue(o.PlantId, out var d) && Changed(lastChange, d)),
            _ => source.Where(o => decisions.TryGetValue(o.PlantId, out var d) && d.Decision == decisionFilter),
        };
        var filtered = source.ToList();

        var page = Math.Clamp(query.Page, 1, InputRules.MaxPage);
        var size = Math.Clamp(query.PageSize, 1, MaxPageSize);
        var pageOutcomes = filtered.Skip((int)((long)(page - 1) * size)).Take(size).ToList();
        // One grouped query for the page's photo counts and covers.
        var photos = await PhotoSummaries.LoadAsync(_db, projectId, pageOutcomes.Select(o => o.PlantId).ToList());
        var items = pageOutcomes.Select(o => ToDto(o, decisions.GetValueOrDefault(o.PlantId), lastChange, photos.GetValueOrDefault(o.PlantId))).ToList();

        return new RankingDto
        {
            PopulationId = populationId,
            PlantCount = plants.Count,
            RankedCount = result.Ranked.Count,
            CutCount = result.Cut.Count,
            ScoredTraitCount = result.ScoredTraitCount,
            DecisionCounts = new RankingDecisionCountsDto
            {
                Keep = decisions.Values.Count(d => d.Decision == SelectionDecisions.Keep),
                Maybe = decisions.Values.Count(d => d.Decision == SelectionDecisions.Maybe),
                Discard = decisions.Values.Count(d => d.Decision == SelectionDecisions.Discard),
                Undecided = plants.Count - decisions.Count,
                ToReview = decisions.Values.Count(d => Changed(lastChange, d)),
            },
            Traits = result.Traits.Select(t => new RankingTraitDto
            {
                TraitId = t.TraitId, Name = t.Name, Type = t.Type, Weight = t.Weight, State = t.State,
                Direction = specs.First(x => x.TraitId == t.TraitId).Direction,
                DesiredLabel = DesiredLabel(specs.First(x => x.TraitId == t.TraitId)),
            }).ToList(),
            RankedPlantIds = query.IncludeOrder ? result.Ranked.Select(o => o.PlantId).ToList() : null,
            Items = new PagedResultDto<RankedPlantDto>
            {
                Items = items, TotalCount = filtered.Count, Page = page, PageSize = size,
            },
        };
    }

    private static bool Changed(DateTime? lastChange, SelectionDecision d) => lastChange is { } changed && changed > d.DecidedAt;

    private static string? DesiredLabel(TraitSpec t) =>
        t.Type == TraitTypes.Category && t.DesiredOptionId is { } id ? t.Options.FirstOrDefault(o => o.Id == id)?.Label : null;

    private static DateTime? Latest(params DateTime?[] moments) => moments.Where(m => m is not null).DefaultIfEmpty().Max();

    private static RankedPlantDto ToDto(PlantOutcome o, SelectionDecision? decision, DateTime? lastChange, PhotoSummaries.Summary? photos) => new()
    {
        PlantId = o.PlantId,
        Tag = o.Tag,
        PhotoCount = photos?.Count ?? 0,
        CoverPhotoId = photos?.CoverPhotoId,
        Rank = o.Rank,
        Score = o.Score,
        Incomplete = o.Incomplete,
        Missing = o.Missing.Select(m => new RankingMissingDto { TraitId = m.TraitId, Name = m.Name }).ToList(),
        Contributions = o.Contributions.Select(c => new RankingContributionDto
        {
            TraitId = c.TraitId, Weight = c.Weight, Score = c.Score, Value = c.Value, OptionLabel = c.OptionLabel,
        }).ToList(),
        CutReasons = o.CutReasons.Select(c => new RankingCutReasonDto
        {
            TraitId = c.TraitId, TraitName = c.TraitName, Rule = c.Rule, ValueLabel = c.ValueLabel, LimitLabel = c.LimitLabel,
        }).ToList(),
        Decision = decision is null ? null : new RankedPlantDecisionDto
        {
            Decision = decision.Decision,
            Note = decision.Note,
            DecidedAt = decision.DecidedAt,
            RankingChanged = Changed(lastChange, decision),
        },
    };

    private static PedigreeException BadFilter(string field, string message) =>
        new(field, PedigreeCodes.InvalidInput, message);

    // ---- one decision ----

    public async Task<DecisionDto?> SetDecisionAsync(string projectId, int populationId, string plantId, SetDecisionRequest request)
    {
        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return null;
        var plant = await scope.FindPlantAsync(plantId);
        if (plant is null) return null;
        if (plant.PopulationId != populationId) throw NotInPopulation("plantId");

        var decision = ValidateDecision(request.Decision, "decision");
        var note = TraitValueRules.ValidateNote(request.Note, "note");

        // A plant that moves between the check and the insert makes the
        // database refuse the row (composite foreign key); the retry then sees
        // the move and answers 409 (or 404 when the plant is gone).
        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            var current = await scope.FindPlantAsync(plantId);
            if (current is null) return null;
            if (current.PopulationId != populationId) throw NotInPopulation("plantId");

            var now = DateTime.UtcNow;
            var row = await _db.SelectionDecisions.FirstOrDefaultAsync(d =>
                d.ProjectId == projectId && d.PopulationId == populationId && d.PlantId == plantId);
            if (row is null)
            {
                row = new SelectionDecision { ProjectId = projectId, PopulationId = populationId, PlantId = plantId };
                _db.SelectionDecisions.Add(row);
            }
            row.Decision = decision;
            row.Note = note;
            row.DecidedAt = now;
            await ServiceWrites.TouchProjectAsync(_db, projectId, now);
            await _db.SaveChangesAsync();
            return new DecisionDto { PlantId = plantId, Decision = decision, Note = note, DecidedAt = now };
        });
    }

    public async Task<bool> ClearDecisionAsync(string projectId, int populationId, string plantId)
    {
        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return false;
        var plant = await scope.FindPlantAsync(plantId);
        if (plant is null) return false;
        if (plant.PopulationId != populationId) throw NotInPopulation("plantId");

        await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await DeleteRowsAsync(projectId, populationId, new[] { plantId });
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            await _db.SaveChangesAsync();
            return true;
        });
        return true;
    }

    // ---- bulk ----

    public async Task<BulkDecisionsResultDto?> BulkAsync(string projectId, int populationId, BulkDecisionsRequest request)
    {
        // 1. The shape of the request: nothing is looked up until all of it is valid.
        var items = request.Items;
        if (items is null || items.Count < 1 || items.Count > MaxBulkItems)
            throw new PedigreeException("items", PedigreeCodes.InvalidInput, "Send 1 to 1000 plants at a time.");

        var seen = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < items.Count; i++)
        {
            var item = items[i];
            if (item is null || string.IsNullOrWhiteSpace(item.PlantId) || item.PlantId.Length > 255)
                throw new PedigreeException($"items[{i}].plantId", PedigreeCodes.InvalidInput, "Every item needs a plant.");
            if (item.Decision is not null) ValidateDecision(item.Decision, $"items[{i}].decision");
            if (!seen.Add(item.PlantId))
                throw new PedigreeException($"items[{i}].plantId", PedigreeCodes.InvalidInput, "A plant is listed twice.");
        }

        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return null;

        var ids = items.Select(i => i.PlantId).ToList();
        var clearIds = items.Where(i => i.Decision is null).Select(i => i.PlantId).ToList();
        var sets = items.Where(i => i.Decision is not null).ToList();

        // 2. Resolve every plant with the project in one query, then write in
        // one transaction. On a retry the plants are resolved again.
        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            var found = await _db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && ids.Contains(i.PlantId))
                .Select(i => new { i.PlantId, i.PopulationId })
                .ToDictionaryAsync(i => i.PlantId, i => i.PopulationId, StringComparer.Ordinal);
            if (found.Count != ids.Count) return null;
            for (var i = 0; i < items.Count; i++)
            {
                if (found[items[i].PlantId] != populationId) throw NotInPopulation($"items[{i}].plantId");
            }

            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            var now = DateTime.UtcNow;

            if (clearIds.Count > 0) await DeleteRowsAsync(projectId, populationId, clearIds);

            if (sets.Count > 0)
            {
                var setIds = sets.Select(s => s.PlantId).ToList();
                var existing = (await _db.SelectionDecisions
                        .Where(d => d.ProjectId == projectId && d.PopulationId == populationId && setIds.Contains(d.PlantId))
                        .ToListAsync())
                    .ToDictionary(d => d.PlantId, StringComparer.Ordinal);
                foreach (var set in sets)
                {
                    if (!existing.TryGetValue(set.PlantId, out var row))
                    {
                        row = new SelectionDecision { ProjectId = projectId, PopulationId = populationId, PlantId = set.PlantId };
                        _db.SelectionDecisions.Add(row);
                    }
                    // A plant's existing note stays; only the decision and the time change.
                    row.Decision = set.Decision!;
                    row.DecidedAt = now;
                }
            }

            await ServiceWrites.TouchProjectAsync(_db, projectId, now);
            await _db.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
            return new BulkDecisionsResultDto { Saved = sets.Count, Cleared = clearIds.Count };
        });
    }

    // Removes decisions by project, population and plant (never by id alone).
    private async Task DeleteRowsAsync(string projectId, int populationId, IReadOnlyCollection<string> plantIds)
    {
        var rows = _db.SelectionDecisions.Where(d => d.ProjectId == projectId && d.PopulationId == populationId && plantIds.Contains(d.PlantId));
        if (_db.Database.IsRelational())
        {
            await rows.ExecuteDeleteAsync();
        }
        else
        {
            _db.SelectionDecisions.RemoveRange(await rows.ToListAsync());
        }
    }

    // ---- kept plants ----

    private IQueryable<KeptPlantDto> KeptQuery(string projectId, int populationId) =>
        from d in _db.SelectionDecisions.AsNoTracking()
        join i in _db.ProjectItems.AsNoTracking() on new { d.ProjectId, d.PlantId } equals new { i.ProjectId, i.PlantId }
        where d.ProjectId == projectId && d.PopulationId == populationId && d.Decision == SelectionDecisions.Keep
            && i.PopulationId == populationId
        orderby i.Tag
        select new KeptPlantDto { PlantId = i.PlantId, Tag = i.Tag, Note = d.Note, DecidedAt = d.DecidedAt };

    public async Task<PagedResultDto<KeptPlantDto>?> GetKeptPageAsync(string projectId, int populationId, int page, int pageSize)
    {
        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return null;

        var p = Math.Clamp(page, 1, InputRules.MaxPage);
        var size = Math.Clamp(pageSize, 1, MaxPageSize);
        var query = KeptQuery(projectId, populationId);
        var total = await query.CountAsync();
        var rows = await query.Skip((int)((long)(p - 1) * size)).Take(size).ToListAsync();
        await AddSeedCountsAsync(projectId, rows);
        return new PagedResultDto<KeptPlantDto> { Items = rows, TotalCount = total, Page = p, PageSize = size };
    }

    public async Task<IReadOnlyList<KeptPlantDto>> GetKeptPlantsAsync(string projectId, int populationId)
    {
        var rows = await KeptQuery(projectId, populationId).ToListAsync();
        await AddSeedCountsAsync(projectId, rows);
        return rows;
    }

    // One grouped query for the whole page: how often each plant was selfed
    // and what came of it. Only this project's pollinations and lots.
    private async Task AddSeedCountsAsync(string projectId, List<KeptPlantDto> rows)
    {
        if (rows.Count == 0) return;
        var ids = rows.Select(r => r.PlantId).ToList();
        var perPollination = await (
                from po in _db.Pollinations.AsNoTracking()
                where po.ProjectId == projectId && po.IsSelf && po.MotherPlantId != null && ids.Contains(po.MotherPlantId)
                join l in _db.SeedLots.AsNoTracking().Where(x => x.ProjectId == projectId) on po.Id equals l.PollinationId into lots
                select new
                {
                    Plant = po.MotherPlantId!,
                    Lots = lots.Count(),
                    Seed = lots.Sum(x => x.SeedCount ?? 0),
                    Sown = lots.Sum(x => x.SownCount),
                })
            .ToListAsync();
        var byPlant = perPollination.GroupBy(x => x.Plant, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.ToList());

        // Crosses, in both roles, in one more grouped query (selfs excluded).
        var crossRows = await _db.Pollinations.AsNoTracking()
            .Where(po => po.ProjectId == projectId && !po.IsSelf
                && ((po.MotherPlantId != null && ids.Contains(po.MotherPlantId)) || (po.FatherPlantId != null && ids.Contains(po.FatherPlantId))))
            .Select(po => new { po.MotherPlantId, po.FatherPlantId })
            .ToListAsync();
        var asMother = crossRows.Where(c => c.MotherPlantId != null).GroupBy(c => c.MotherPlantId!, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count());
        var asFather = crossRows.Where(c => c.FatherPlantId != null).GroupBy(c => c.FatherPlantId!, StringComparer.Ordinal).ToDictionary(g => g.Key, g => g.Count());
        foreach (var row in rows)
        {
            row.CrossedAsMotherCount = asMother.GetValueOrDefault(row.PlantId);
            row.CrossedAsFatherCount = asFather.GetValueOrDefault(row.PlantId);
        }
        foreach (var row in rows)
        {
            if (!byPlant.TryGetValue(row.PlantId, out var list)) continue;
            row.SelfedCount = list.Count;
            row.LotCount = list.Sum(x => x.Lots);
            row.SeedCount = list.Sum(x => x.Seed);
            row.SownCount = list.Sum(x => x.Sown);
        }
    }

    // ---- rules ----

    private static string ValidateDecision(string? decision, string field)
    {
        if (decision is null || !SelectionDecisions.All.Contains(decision))
            throw new PedigreeException(field, PedigreeCodes.InvalidInput, "A decision is keep, maybe or discard.");
        return decision;
    }

    private static PedigreeException NotInPopulation(string field) =>
        PedigreeException.Conflict(field, PedigreeCodes.PlantNotInPopulation, "That plant is not in this population.");
}
