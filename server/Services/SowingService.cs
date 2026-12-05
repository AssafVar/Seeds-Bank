using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Seeds;

namespace SeedsBank.Server.Services;

// Sowing: seed from lots becomes seedlings, through the same planner and tag
// code as a plain create. Lock order for every write here, the same as the
// rest of the seed code (see SeedQueries): the project row, then the lot rows
// (id order), then the line counters (line id order), then the plants. Undo:
// the project row, the sowing, the lots, the seedlings, then the lines and
// populations it created (id order).
public class SowingService : ISowingService
{
    private const int WriteAttempts = 3;

    private readonly AppDbContext _db;
    private readonly PedigreeOptions _options;
    private readonly PlacementPlanner _planner;
    private readonly PlantCreator _creator;

    public SowingService(AppDbContext db, IOptions<PedigreeOptions> options)
    {
        _db = db;
        _options = options.Value;
        _planner = new PlacementPlanner(db);
        _creator = new PlantCreator(db, _planner);
    }

    // ---- the request, checked ----

    private sealed record ItemInput(long LotId, int Quantity);

    private sealed record Input(
        List<ItemInput> Items, long Total, DateOnly? SownOn, string Season, short? Year,
        int? FieldId, int? LineId, bool StartNewLine, string? NewLineName);

    // Shape only: nothing is looked up. Every quantity is checked before any sum,
    // and the sum is a long, so no request can overflow the total.
    private Input Validate(SowingPlanRequest request)
    {
        var items = request.Items;
        if (items is null || items.Count < 1) throw Invalid("items", "Pick at least one lot to sow.");
        if (items.Count > _options.MaxLotsPerSowing)
            throw SeedRules.Quota($"A sowing takes at most {_options.MaxLotsPerSowing} lots.");

        var seen = new HashSet<long>();
        var list = new List<ItemInput>(items.Count);
        for (var i = 0; i < items.Count; i++)
        {
            var item = items[i];
            if (item is null || item.LotId is null) throw Invalid($"items[{i}].lotId", "Every item needs a lot.");
            if (!seen.Add(item.LotId.Value)) throw Invalid($"items[{i}].lotId", "A lot is listed twice.");
            if (item.Quantity is null || item.Quantity < 1 || item.Quantity > SeedLimits.MaxSowingTotal)
                throw Invalid($"items[{i}].quantity", "Sow 1 to 1,000 seeds from each lot.");
            list.Add(new ItemInput(item.LotId.Value, item.Quantity.Value));
        }
        var total = list.Sum(i => (long)i.Quantity);
        if (total > SeedLimits.MaxSowingTotal) throw Invalid("items", "A sowing makes at most 1,000 seedlings.");

        var season = InputRules.ValidateSeason(request.Season) ?? throw Invalid("season", "Pick a season.");
        var year = InputRules.ValidateYear(request.Year);
        var sownOn = request.SownOn is null ? (DateOnly?)null : SeedRules.Date(request.SownOn, "sownOn");
        if (!string.IsNullOrWhiteSpace(request.NewLineName)) InputRules.ValidateLineName(request.NewLineName);

        return new Input(list, total, sownOn, season, year, request.FieldId, request.LineId, request.StartNewLine, request.NewLineName);
    }

    // ---- the plan (read-only; shared by the preview and the sowing) ----

    private sealed class Group
    {
        public PairPlacement First { get; set; } = null!;
        public List<int> ItemIndexes { get; } = new();
        public Plan Plan { get; set; } = null!;
    }

    private sealed class SowPlan
    {
        public Dictionary<long, SeedRow> Lots { get; init; } = null!;
        public List<Group> Groups { get; init; } = null!;
        public Dictionary<string, ParentInfo> Parents { get; init; } = null!;
    }

    private async Task<SowPlan> PlanAsync(string projectId, Input input, bool track)
    {
        var scope = new ProjectScope(_db, projectId);

        // 1. The lots, with their pollinations and parents, in one query. A
        //    lot of another project is an unknown lot.
        var ids = input.Items.Select(i => i.LotId).ToList();
        var lots = (await SeedQueries.Rows(_db, projectId).Where(r => r.Lot != null && ids.Contains(r.Lot.Id)).ToListAsync())
            .ToDictionary(r => r.Lot!.Id);

        // 2. State rules, in the order the breeder listed the lots.
        for (var i = 0; i < input.Items.Count; i++)
        {
            var item = input.Items[i];
            if (!lots.TryGetValue(item.LotId, out var row)) throw PedigreeException.LotNotFound($"items[{i}].lotId");
            if (row.Po.MotherPlantId is null || row.Po.FatherPlantId is null) throw ParentRemoved(i);
            if (row.Lot!.SeedCount is null) throw NotCounted(i);
            var left = row.Lot.SeedCount.Value - row.Lot.SownCount;
            if (item.Quantity > left) throw OverSown(i, left);
        }

        // 3. Where each pair of parents goes (one batched call), then the groups.
        var pairs = input.Items.Select(i => (lots[i.LotId].Po.MotherPlantId!, lots[i.LotId].Po.FatherPlantId!)).ToList();
        var batch = await _planner.PlaceManyAsync(projectId, pairs, input.LineId, input.StartNewLine, input.NewLineName);

        // A group per (line, kind, generation). Seed that starts a new line
        // (a founder self, a first cross) gets a new line per pair of parents.
        var groups = new Dictionary<(int Line, char Kind, int Generation, string? Mother, string? Father), Group>();
        for (var i = 0; i < input.Items.Count; i++)
        {
            if (!batch.Pairs.TryGetValue(pairs[i], out var pair)) throw ParentRemoved(i);
            var placement = pair.Placement;

            var key = placement.LineId is { } lineId
                ? (lineId, placement.Kind, placement.Generation, (string?)null, (string?)null)
                : (int.MaxValue, placement.Kind, placement.Generation, pairs[i].Item1, pairs[i].Item2);
            if (!groups.TryGetValue(key, out var group))
            {
                group = new Group { First = pair };
                groups[key] = group;
            }
            group.ItemIndexes.Add(i);
        }

        // Existing lines first, in line-id order (the order the counters are locked in), new lines last.
        var ordered = groups.OrderBy(g => g.Key.Line).ThenBy(g => g.Key.Kind).ThenBy(g => g.Key.Generation).Select(g => g.Value).ToList();

        var newLineGroups = ordered.Where(g => g.First.Placement.LineId is null).ToList();
        if (newLineGroups.Count > 1)
        {
            // A name the breeder typed fits one new line only.
            if (!string.IsNullOrWhiteSpace(input.NewLineName))
            {
                throw Invalid("newLineName", "These seeds start one new line per pair of parents. Leave the name blank, or sow one pair of parents at a time.");
            }
            // Default names are unique against the project's lines; make them unique within this sowing too.
            var taken = new HashSet<string>(batch.Lines.Values.Select(l => l.Name), StringComparer.OrdinalIgnoreCase);
            foreach (var group in newLineGroups)
            {
                var name = PedigreeRules.UniqueLineName(group.First.Placement.NewLineName!, taken);
                taken.Add(name);
                if (name != group.First.Placement.NewLineName)
                {
                    group.First = group.First with { Placement = group.First.Placement with { NewLineName = name } };
                }
            }
        }

        // 4. The line and population each group lands in. Every id is looked up with the project.
        var field = input.FieldId is null ? null : await scope.RequireFieldAsync(input.FieldId);
        var adopted = new HashSet<int>();
        foreach (var group in ordered)
        {
            var plan = await _planner.ResolveTargetAsync(scope, group.First.Placement, group.First.Mother, group.First.Father,
                null, field, input.Season, input.Year, track);

            // An empty placeholder population can be adopted by one group only.
            if (plan.Population is { Kind: null } placeholder && !adopted.Add(placeholder.Id))
            {
                plan = new Plan
                {
                    Placement = plan.Placement, Mother = plan.Mother, Father = plan.Father, Line = plan.Line, Population = null,
                    Season = input.Season, Year = input.Year, FieldId = field?.Id, FieldName = field?.Name,
                };
            }
            group.Plan = plan;
        }

        // 5. The caps, for the whole plan, before anything is written.
        await EnsureCapsAsync(projectId, input.Total, ordered);

        var parents = new Dictionary<string, ParentInfo>(StringComparer.Ordinal);
        foreach (var pair in batch.Pairs.Values)
        {
            parents[pair.Mother.PlantId] = pair.Mother;
            parents[pair.Father.PlantId] = pair.Father;
        }

        return new SowPlan { Lots = lots, Groups = ordered, Parents = parents };
    }

    private async Task EnsureCapsAsync(string projectId, long total, List<Group> groups)
    {
        var existing = await _db.ProjectItems.CountAsync(i => i.ProjectId == projectId);
        if (existing + total > _options.MaxPlantsPerProject)
            throw SeedRules.Quota($"This project is at its limit of {_options.MaxPlantsPerProject} plants.");

        var newLines = groups.Count(g => g.Plan.Line is null);
        if (newLines > 0 && await _db.Lines.CountAsync(l => l.ProjectId == projectId) + newLines > _options.MaxLinesPerProject)
            throw SeedRules.Quota($"This project is at its limit of {_options.MaxLinesPerProject} lines.");

        var newByLine = groups.Where(g => g.Plan.Line is not null && g.Plan.Population is null)
            .GroupBy(g => g.Plan.Line!.Id).ToDictionary(g => g.Key, g => g.Count());
        if (newByLine.Count > 0)
        {
            var lineIds = newByLine.Keys.ToList();
            var current = await _db.Populations.AsNoTracking()
                .Where(p => p.ProjectId == projectId && lineIds.Contains(p.LineId))
                .GroupBy(p => p.LineId).Select(g => new { LineId = g.Key, Count = g.Count() })
                .ToDictionaryAsync(g => g.LineId, g => g.Count);
            foreach (var (lineId, added) in newByLine)
            {
                if (current.GetValueOrDefault(lineId) + added > _options.MaxPopulationsPerLine)
                    throw SeedRules.Quota($"This line is at its limit of {_options.MaxPopulationsPerLine} populations.");
            }
        }
    }

    // ---- preview ----

    public async Task<SowingPreviewDto> PreviewAsync(string projectId, SowingPlanRequest request)
    {
        var input = Validate(request);
        var plan = await PlanAsync(projectId, input, track: false);

        // The tags the sowing would hand out: the same numbering, group by
        // group in the order the counters are used, with a line's counter
        // shared by its groups.
        var state = new Dictionary<int, (int Seq, HashSet<string> Taken)>();
        var takenCodes = plan.Groups.Any(g => g.Plan.Line is null) ? await _planner.TakenCodesAsync(projectId) : new List<string>();
        var groups = new List<SowingPreviewGroupDto>();
        var newLineKey = 0;
        foreach (var group in plan.Groups)
        {
            var placement = group.Plan.Placement;
            var count = group.ItemIndexes.Sum(i => input.Items[i].Quantity);
            string code;
            bool founders;
            int key;
            if (group.Plan.Line is { } line)
            {
                code = line.Code; founders = line.IsFounders; key = line.Id;
            }
            else
            {
                // Each new line has its own code (made in this order by the sowing) and its own numbering.
                code = LineCodes.From(placement.NewLineName, takenCodes); founders = false; key = --newLineKey;
                takenCodes.Add(code);
            }
            if (!state.TryGetValue(key, out var lineState))
            {
                lineState = (group.Plan.Line?.NextSeq ?? 1, await _planner.TakenTagsAsync(projectId, code));
            }
            string? first = null, last = null;
            var seq = lineState.Seq;
            for (var n = 0; n < count; n++)
            {
                var next = TagFormatter.NextFree(code, founders, placement.Kind, placement.Generation, seq, lineState.Taken.Contains);
                lineState.Taken.Add(next.Tag);
                seq = next.Seq + 1;
                first ??= next.Tag;
                last = next.Tag;
            }
            state[key] = (seq, lineState.Taken);

            var population = group.Plan.Population;
            groups.Add(new SowingPreviewGroupDto
            {
                LineId = group.Plan.Line?.Id,
                LineName = group.Plan.Line?.Name ?? placement.NewLineName ?? string.Empty,
                StartsNewLine = group.Plan.Line is null,
                Kind = placement.Kind.ToString(),
                Generation = placement.Generation,
                Label = TagFormatter.Label(placement.Kind, placement.Generation),
                PopulationName = PopulationNames.Name(group.Plan.Season, group.Plan.Year, group.Plan.FieldName),
                Action = population is null ? "creates" : "joins",
                ExistingPlantCount = population is null ? 0
                    : await _db.ProjectItems.CountAsync(i => i.ProjectId == projectId && i.PopulationId == population.Id),
                PlantCount = count,
                FirstTag = first,
                LastTag = last,
                LotIds = group.ItemIndexes.Select(i => input.Items[i].LotId).ToList(),
            });
        }

        return new SowingPreviewDto
        {
            Total = (int)input.Total,
            Groups = groups,
            Items = input.Items.Select(item =>
            {
                var row = plan.Lots[item.LotId];
                var left = row.Lot!.SeedCount!.Value - row.Lot.SownCount;
                return new SowingPreviewItemDto
                {
                    LotId = item.LotId, Quantity = item.Quantity, Remaining = left, RemainingAfter = left - item.Quantity,
                    Mother = SeedQueries.ParentRef(row.Po.MotherPlantId, row.MotherTag, row.Po.MotherRemovedTag),
                    Father = SeedQueries.ParentRef(row.Po.FatherPlantId, row.FatherTag, row.Po.FatherRemovedTag),
                };
            }).ToList(),
        };
    }

    // ---- sow ----

    public async Task<SowingDto> SowAsync(string projectId, SowingRequest request)
    {
        var input = Validate(request);
        if (request.ClientRequestId is null || request.ClientRequestId == Guid.Empty)
            throw Invalid("clientRequestId", "Send an id for this request.");
        var requestId = request.ClientRequestId.Value;

        var (sowingId, replayed) = await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            var now = DateTime.UtcNow;

            // The project row lock first (the global order): a second sowing waits here and then sees this one.
            await SeedQueries.LockProjectAsync(_db, projectId, now);

            // Replay: the same request again answers with what it made, before any cap or state check.
            var existing = await _db.Sowings.AsNoTracking()
                .Where(s => s.ProjectId == projectId && s.ClientRequestId == requestId)
                .Select(s => new { s.Id, s.SownOn }).FirstOrDefaultAsync();
            if (existing is not null)
            {
                await EnsureSameRequestAsync(projectId, existing.Id, existing.SownOn, input);
                return (existing.Id, true);
            }

            var plan = await PlanAsync(projectId, input, track: true);
            var sownOn = input.SownOn ?? SeedRules.UtcToday();

            // The lots: one conditional UPDATE each, in lot-id order. The row is
            // locked and checked in one statement, so a second device waits and
            // is checked against what the first left.
            foreach (var index in Enumerable.Range(0, input.Items.Count).OrderBy(i => input.Items[i].LotId))
            {
                await TakeSeedAsync(projectId, input.Items[index], index);
            }

            var sowing = new Sowing
            {
                ProjectId = projectId, SownOn = sownOn, Total = (int)input.Total, ClientRequestId = requestId, CreatedAt = now,
            };
            foreach (var item in input.Items)
            {
                sowing.Items.Add(new SowingItem { ProjectId = projectId, LotId = item.LotId, Quantity = item.Quantity });
            }
            _db.Sowings.Add(sowing);
            await _db.SaveChangesAsync();

            // The line counters, in line-id order, before any plant is written.
            await LockCountersAsync(projectId, plan.Groups);

            foreach (var group in plan.Groups)
            {
                var segments = group.ItemIndexes.Select(i =>
                {
                    var po = plan.Lots[input.Items[i].LotId].Po;
                    return new PlantSegment(plan.Parents[po.MotherPlantId!], plan.Parents[po.FatherPlantId!],
                        input.Items[i].Quantity, sowing.Items[i].Id);
                }).ToList();

                var created = await _creator.CreateAsync(projectId, group.Plan, segments, customTag: null, callerOwnsTransaction: true);
                sowing.Populations.Add(new SowingPopulation
                {
                    ProjectId = projectId, PopulationId = created.Population.Id,
                    CreatedPopulation = group.Plan.Population is null, CreatedLine = group.Plan.Line is null,
                });
            }
            await _db.SaveChangesAsync();

            if (transaction is not null) await transaction.CommitAsync();
            return (sowing.Id, false);
        });

        return (await BuildAsync(projectId, sowingId, replayed))!;
    }

    private async Task TakeSeedAsync(string projectId, ItemInput item, int index)
    {
        if (_db.Database.IsRelational())
        {
            var q = item.Quantity;
            var affected = await _db.SeedLots
                .Where(l => l.ProjectId == projectId && l.Id == item.LotId && l.SeedCount != null && l.SeedCount - l.SownCount >= q)
                .ExecuteUpdateAsync(u => u
                    .SetProperty(l => l.SownCount, l => l.SownCount + q)
                    .SetProperty(l => l.RowVersion, l => l.RowVersion + 1));
            if (affected == 1) return;

            // Zero rows: read the lot again to say which rule it broke.
            var lot = await _db.SeedLots.AsNoTracking()
                .Where(l => l.ProjectId == projectId && l.Id == item.LotId)
                .Select(l => new { l.SeedCount, l.SownCount }).FirstOrDefaultAsync();
            if (lot is null) throw PedigreeException.LotNotFound($"items[{index}].lotId");
            if (lot.SeedCount is null) throw NotCounted(index);
            throw OverSown(index, Math.Max(0, lot.SeedCount.Value - lot.SownCount));
        }
        else
        {
            var lot = await _db.SeedLots.FirstOrDefaultAsync(l => l.ProjectId == projectId && l.Id == item.LotId)
                ?? throw PedigreeException.LotNotFound($"items[{index}].lotId");
            if (lot.SeedCount is null) throw NotCounted(index);
            if (lot.SeedCount.Value - lot.SownCount < item.Quantity) throw OverSown(index, lot.SeedCount.Value - lot.SownCount);
            _db.Entry(lot).Property(l => l.RowVersion).OriginalValue = lot.RowVersion;
            lot.SownCount += item.Quantity;
            lot.RowVersion++;
            await _db.SaveChangesAsync();
        }
    }

    // SELECT ... FOR UPDATE on the counters of the lines the groups use, in line-id order.
    private async Task LockCountersAsync(string projectId, List<Group> groups)
    {
        if (!_db.Database.IsRelational()) return;
        var lineIds = groups.Where(g => g.Plan.Line is not null).Select(g => g.Plan.Line!.Id).Distinct().OrderBy(i => i).ToArray();
        if (lineIds.Length == 0) return;
        await _db.Database
            .SqlQuery<int>($"SELECT id AS \"Value\" FROM lines WHERE project_id = {projectId} AND id = ANY({lineIds}) ORDER BY id FOR UPDATE")
            .ToListAsync();
    }

    // A replay must say the same thing: the same lots and quantities, and the
    // same season, year and field when the populations still have them.
    private async Task EnsureSameRequestAsync(string projectId, long sowingId, DateOnly sownOn, Input input)
    {
        var items = await _db.SowingItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.SowingId == sowingId)
            .Select(i => new { i.LotId, i.Quantity }).ToListAsync();
        var same = items.Count == input.Items.Count
            && input.Items.All(r => items.Any(i => i.LotId == r.LotId && i.Quantity == r.Quantity))
            && (input.SownOn is null || input.SownOn == sownOn);
        if (same)
        {
            var populations = await (from sp in _db.SowingPopulations.AsNoTracking()
                                     where sp.ProjectId == projectId && sp.SowingId == sowingId
                                     join p in _db.Populations.AsNoTracking().Where(x => x.ProjectId == projectId) on sp.PopulationId equals p.Id
                                     join l in _db.Lines.AsNoTracking().Where(x => x.ProjectId == projectId) on p.LineId equals l.Id
                                     select new { p.Season, p.Year, p.FieldId, p.LineId, LineName = l.Name, sp.CreatedLine }).ToListAsync();
            // The line options are not stored, so they are checked against what the sowing made.
            same = populations.All(p => p.Season == input.Season && p.Year == input.Year && p.FieldId == input.FieldId)
                && (input.LineId is null || populations.Any(p => p.LineId == input.LineId))
                && (!input.StartNewLine || populations.Any(p => p.CreatedLine))
                && (string.IsNullOrWhiteSpace(input.NewLineName)
                    || populations.Any(p => p.CreatedLine && string.Equals(p.LineName, input.NewLineName.Trim(), StringComparison.OrdinalIgnoreCase)));
        }
        if (!same)
        {
            throw PedigreeException.Conflict(null, PedigreeCodes.BatchMismatch,
                "That request id was already used for a different sowing.");
        }
    }

    // ---- read ----

    public Task<SowingDto?> GetAsync(string projectId, long sowingId) => BuildAsync(projectId, sowingId, false);

    // The sowing as the breeder sees it: its lots and populations (never its
    // plants) and whether undo is open right now (a hint: undo checks again under lock).
    private async Task<SowingDto?> BuildAsync(string projectId, long sowingId, bool replayed)
    {
        var sowing = await _db.Sowings.AsNoTracking().FirstOrDefaultAsync(s => s.ProjectId == projectId && s.Id == sowingId);
        if (sowing is null) return null;

        var items = await _db.SowingItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.SowingId == sowingId).OrderBy(i => i.Id).ToListAsync();
        var lotIds = items.Select(i => i.LotId).ToList();
        var lots = (await SeedQueries.Rows(_db, projectId).Where(r => r.Lot != null && lotIds.Contains(r.Lot.Id)).ToListAsync())
            .ToDictionary(r => r.Lot!.Id);

        var populations = await (from sp in _db.SowingPopulations.AsNoTracking()
                                 where sp.ProjectId == projectId && sp.SowingId == sowingId
                                 join p in _db.Populations.AsNoTracking().Where(x => x.ProjectId == projectId) on sp.PopulationId equals p.Id
                                 join l in _db.Lines.AsNoTracking().Where(x => x.ProjectId == projectId) on p.LineId equals l.Id
                                 join f0 in _db.Fields.AsNoTracking().Where(x => x.ProjectId == projectId) on p.FieldId equals f0.Id into fg
                                 from f in fg.DefaultIfEmpty()
                                 orderby sp.Id
                                 select new
                                 {
                                     p.Id, p.LineId, LineName = l.Name, p.Kind, p.Generation, p.Season, p.Year,
                                     FieldName = f.Name, sp.CreatedPopulation, sp.CreatedLine,
                                 }).ToListAsync();

        var itemIds = items.Select(i => (long?)i.Id).ToList();
        var plants = await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && itemIds.Contains(i.SowingItemId))
            .Select(i => new { i.PlantId, i.PopulationId, i.Tag, i.RowVersion }).ToListAsync();
        var reason = await SowingUndoGuard.ReasonAsync(_db, projectId, plants.Select(p => p.PlantId).ToList(),
            plants.Count(p => p.RowVersion > 1));

        var byPopulation = plants.GroupBy(p => p.PopulationId).ToDictionary(g => g.Key,
            g => g.Select(p => p.Tag).OrderBy(t => t.Length).ThenBy(t => t, StringComparer.Ordinal).ToList());

        return new SowingDto
        {
            Id = sowing.Id,
            ProjectId = projectId,
            SownOn = sowing.SownOn,
            Total = sowing.Total,
            ClientRequestId = sowing.ClientRequestId,
            Replayed = replayed,
            CreatedAt = sowing.CreatedAt,
            CanUndo = reason is null,
            UndoBlockedReason = reason,
            Items = items.Select(i =>
            {
                var row = lots.GetValueOrDefault(i.LotId);
                return new SowingItemDto
                {
                    LotId = i.LotId,
                    PollinationId = row?.Po.Id ?? 0,
                    Quantity = i.Quantity,
                    Remaining = row?.Lot?.SeedCount is { } count ? count - row.Lot.SownCount : null,
                    Mother = row is null ? null : SeedQueries.ParentRef(row.Po.MotherPlantId, row.MotherTag, row.Po.MotherRemovedTag),
                    Father = row is null ? null : SeedQueries.ParentRef(row.Po.FatherPlantId, row.FatherTag, row.Po.FatherRemovedTag),
                };
            }).ToList(),
            Populations = populations.Select(p =>
            {
                var tags = byPopulation.GetValueOrDefault(p.Id);
                var kind = p.Kind ?? 'F';
                return new SowingPopulationDto
                {
                    Id = p.Id,
                    LineId = p.LineId,
                    LineName = p.LineName,
                    Name = PopulationNames.Name(p.Season, p.Year, p.FieldName),
                    Label = TagFormatter.Label(kind, p.Generation ?? 0),
                    Kind = p.Kind?.ToString(),
                    Generation = p.Generation ?? 0,
                    Created = p.CreatedPopulation,
                    CreatedLine = p.CreatedLine,
                    PlantCount = tags?.Count ?? 0,
                    FirstTag = tags?.FirstOrDefault(),
                    LastTag = tags?.LastOrDefault(),
                };
            }).ToList(),
        };
    }

    // ---- undo ----

    // False when the sowing does not exist (or is already undone).
    public async Task<bool> UndoAsync(string projectId, long sowingId)
    {
        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);

            // 1. Claim the sowing: the row is locked, so a second undo waits here and then finds nothing.
            if (!await ClaimAsync(projectId, sowingId)) return false;

            var items = await _db.SowingItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && i.SowingId == sowingId)
                .Select(i => new { i.Id, i.LotId, i.Quantity }).OrderBy(i => i.LotId).ToListAsync();
            var itemIds = items.Select(i => (long?)i.Id).ToList();

            // 2. Give the seed back to the lots, in lot-id order. (The in-memory
            //    test provider has no rollback, so there the seedlings are checked first.)
            async Task<List<LockedPlant>> LockAndCheckAsync()
            {
                // 3. Lock the seedlings (hand-deleted ones are simply not there) and check them under the lock.
                var rows = await LockSeedlingsAsync(projectId, itemIds);
                var reason = await SowingUndoGuard.ReasonAsync(_db, projectId,
                    rows.Select(p => p.PlantId).ToList(), rows.Count(p => p.RowVersion > 1));
                if (reason is not null) throw UndoBlocked(reason);
                return rows;
            }

            List<LockedPlant> locked;
            if (_db.Database.IsRelational())
            {
                foreach (var item in items) await ReturnSeedAsync(projectId, item.LotId, item.Quantity);
                locked = await LockAndCheckAsync();
            }
            else
            {
                locked = await LockAndCheckAsync();
                foreach (var item in items) await ReturnSeedAsync(projectId, item.LotId, item.Quantity);
            }

            // 4. Delete exactly the locked seedlings.
            var deleted = await DeleteSeedlingsAsync(projectId, locked.Select(p => p.PlantId).ToList());
            if (deleted != locked.Count) throw UndoBlocked("Something changed while undoing. Try again.");

            // 5. The sowing (its items and population rows go with it), then what it created and left empty.
            var created = await _db.SowingPopulations.AsNoTracking()
                .Where(p => p.ProjectId == projectId && p.SowingId == sowingId)
                .Select(p => new { p.PopulationId, p.CreatedPopulation, p.CreatedLine }).ToListAsync();
            await DeleteSowingAsync(projectId, sowingId);
            await DeleteEmptyCreationsAsync(projectId,
                created.Where(c => c.CreatedPopulation).Select(c => c.PopulationId).ToList(),
                created.Where(c => c.CreatedLine).Select(c => c.PopulationId).ToList());

            if (transaction is not null) await transaction.CommitAsync();
            return true;
        });
    }

    private async Task<bool> ClaimAsync(string projectId, long sowingId)
    {
        if (_db.Database.IsRelational())
        {
            return (await _db.Database
                .SqlQuery<long>($"SELECT id AS \"Value\" FROM sowings WHERE project_id = {projectId} AND id = {sowingId} FOR UPDATE")
                .ToListAsync()).Count == 1;
        }
        return await _db.Sowings.AnyAsync(s => s.ProjectId == projectId && s.Id == sowingId);
    }

    private async Task ReturnSeedAsync(string projectId, long lotId, int quantity)
    {
        if (_db.Database.IsRelational())
        {
            var affected = await _db.SeedLots
                .Where(l => l.ProjectId == projectId && l.Id == lotId && l.SownCount >= quantity)
                .ExecuteUpdateAsync(u => u
                    .SetProperty(l => l.SownCount, l => l.SownCount - quantity)
                    .SetProperty(l => l.RowVersion, l => l.RowVersion + 1));
            if (affected != 1) throw ServiceWrites.WriteConflict();
        }
        else
        {
            var lot = await _db.SeedLots.FirstOrDefaultAsync(l => l.ProjectId == projectId && l.Id == lotId);
            if (lot is null || lot.SownCount < quantity) throw ServiceWrites.WriteConflict();
            _db.Entry(lot).Property(l => l.RowVersion).OriginalValue = lot.RowVersion;
            lot.SownCount -= quantity;
            lot.RowVersion++;
            await _db.SaveChangesAsync();
        }
    }

    private sealed record LockedPlant(string PlantId, int RowVersion);

    private async Task<List<LockedPlant>> LockSeedlingsAsync(string projectId, List<long?> itemIds)
    {
        if (_db.Database.IsRelational())
        {
            var ids = itemIds.Select(i => i!.Value).ToArray();
            return (await _db.Database
                .SqlQuery<LockedRow>($"SELECT plant_id AS \"PlantId\", row_version AS \"RowVersion\" FROM project_items WHERE project_id = {projectId} AND sowing_item_id = ANY({ids}) ORDER BY plant_id FOR UPDATE")
                .ToListAsync()).Select(r => new LockedPlant(r.PlantId, r.RowVersion)).ToList();
        }
        return (await _db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && itemIds.Contains(i.SowingItemId))
                .Select(i => new { i.PlantId, i.RowVersion }).ToListAsync())
            .Select(i => new LockedPlant(i.PlantId, i.RowVersion)).ToList();
    }

    // Only the shape SqlQuery maps onto.
    private sealed class LockedRow
    {
        public string PlantId { get; set; } = null!;
        public int RowVersion { get; set; }
    }

    private async Task<int> DeleteSeedlingsAsync(string projectId, List<string> plantIds)
    {
        if (plantIds.Count == 0) return 0;
        if (_db.Database.IsRelational())
        {
            return await _db.ProjectItems.Where(i => i.ProjectId == projectId && plantIds.Contains(i.PlantId)).ExecuteDeleteAsync();
        }
        var plants = await _db.ProjectItems.Where(i => i.ProjectId == projectId && plantIds.Contains(i.PlantId)).ToListAsync();
        _db.ProjectItems.RemoveRange(plants);
        await _db.SaveChangesAsync();
        return plants.Count;
    }

    private async Task DeleteSowingAsync(string projectId, long sowingId)
    {
        if (_db.Database.IsRelational())
        {
            await _db.Sowings.Where(s => s.ProjectId == projectId && s.Id == sowingId).ExecuteDeleteAsync();
            return;
        }
        var sowing = await _db.Sowings.Include(s => s.Items).Include(s => s.Populations)
            .FirstAsync(s => s.ProjectId == projectId && s.Id == sowingId);
        _db.Sowings.Remove(sowing);
        await _db.SaveChangesAsync();
    }

    // A population the sowing created is deleted when nothing is left in it
    // and no other sowing used it; a line the sowing created, when no
    // population is left in it and no line continues it. Only this project's rows.
    private async Task DeleteEmptyCreationsAsync(string projectId, List<int> createdPopulations, List<int> createdLinePopulations)
    {
        if (createdPopulations.Count == 0 && createdLinePopulations.Count == 0) return;

        var lineIds = await _db.Populations.AsNoTracking()
            .Where(p => p.ProjectId == projectId && createdLinePopulations.Contains(p.Id))
            .Select(p => p.LineId).Distinct().ToListAsync();

        if (_db.Database.IsRelational())
        {
            // Lock the rows first, in their own statements (lines, then populations, id order).
            // A plant or population added at the same moment holds a key-share lock
            // on its population or line until it commits, so this waits for it, and the
            // DELETEs below (each with a fresh snapshot) then see it and keep the row.
            // Without this, a DELETE's "nothing left in it" check could miss that new
            // row, and the ON DELETE CASCADE would remove it.
            var lineArray = lineIds.OrderBy(i => i).ToArray();
            var populationArray = createdPopulations.OrderBy(i => i).ToArray();
            await _db.Database
                .SqlQuery<int>($"SELECT id AS \"Value\" FROM lines WHERE project_id = {projectId} AND id = ANY({lineArray}) ORDER BY id FOR UPDATE")
                .ToListAsync();
            await _db.Database
                .SqlQuery<int>($"SELECT id AS \"Value\" FROM populations WHERE project_id = {projectId} AND id = ANY({populationArray}) ORDER BY id FOR UPDATE")
                .ToListAsync();

            await _db.Populations.Where(p => p.ProjectId == projectId && createdPopulations.Contains(p.Id)
                    && !_db.ProjectItems.Any(i => i.PopulationId == p.Id)
                    && !_db.SowingPopulations.Any(s => s.PopulationId == p.Id))
                .ExecuteDeleteAsync();
            await _db.Lines.Where(l => l.ProjectId == projectId && lineIds.Contains(l.Id) && !l.IsFounders
                    && !_db.Populations.Any(p => p.LineId == l.Id)
                    && !_db.Lines.Any(o => o.SuccessorLineId == l.Id))
                .ExecuteDeleteAsync();
            return;
        }

        var populations = await _db.Populations
            .Where(p => p.ProjectId == projectId && createdPopulations.Contains(p.Id)
                && !_db.ProjectItems.Any(i => i.PopulationId == p.Id)
                && !_db.SowingPopulations.Any(s => s.PopulationId == p.Id))
            .ToListAsync();
        _db.Populations.RemoveRange(populations);
        await _db.SaveChangesAsync();
        var lines = await _db.Lines
            .Where(l => l.ProjectId == projectId && lineIds.Contains(l.Id) && !l.IsFounders
                && !_db.Populations.Any(p => p.LineId == l.Id)
                && !_db.Lines.Any(o => o.SuccessorLineId == l.Id))
            .ToListAsync();
        _db.LineOrigins.RemoveRange(await _db.LineOrigins.Where(o => lines.Select(l => l.Id).Contains(o.LineId)).ToListAsync());
        _db.Lines.RemoveRange(lines);
        await _db.SaveChangesAsync();
    }

    // ---- errors ----

    private static PedigreeException Invalid(string field, string message) =>
        new(field, PedigreeCodes.InvalidInput, message);

    private static PedigreeException ParentRemoved(int index) =>
        PedigreeException.Conflict($"items[{index}].lotId", PedigreeCodes.ParentRemoved,
            "The plant this seed came from was removed, so the seed cannot be sown.");

    private static PedigreeException NotCounted(int index) =>
        PedigreeException.Conflict($"items[{index}].lotId", PedigreeCodes.LotNotCounted,
            "Count the seed of this lot before sowing it.");

    private static PedigreeException OverSown(int index, int left) =>
        PedigreeException.Conflict($"items[{index}].quantity", PedigreeCodes.OverSown,
            left <= 0 ? "No seeds left." : $"Only {SeedRules.Seeds(left)} left.");

    private static PedigreeException UndoBlocked(string reason) =>
        PedigreeException.Conflict(null, PedigreeCodes.UndoBlocked, $"This sowing cannot be undone. {reason}");
}
