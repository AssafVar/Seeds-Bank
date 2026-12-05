using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Pedigree;

internal sealed record PlanInput(
    string? MotherId, string? FatherId, int? LineId, bool StartNewLine, string? NewLineName,
    string? Season, short? Year, int? FieldId, int? PopulationId,
    string? EditingPlantId = null, bool EditingInFounders = false);

internal sealed class Plan
{
    public PlacementResult Placement { get; init; } = null!;
    public ParentInfo? Mother { get; init; }
    public ParentInfo? Father { get; init; }

    // The existing target line, or null when the placement starts a new one.
    public Line? Line { get; init; }

    // The existing population to join (or an empty placeholder to adopt).
    public Population? Population { get; init; }
    public string? Season { get; init; }
    public short? Year { get; init; }
    public int? FieldId { get; init; }
    public string? FieldName { get; init; }
}

// One pair of parents and where its seedlings go (the batched answer).
internal sealed record PairPlacement(ParentInfo Mother, ParentInfo Father, PlacementResult Placement);

internal sealed record BatchPlacement(
    Dictionary<(string Mother, string Father), PairPlacement> Pairs, IReadOnlyDictionary<int, LineInfo> Lines);

// The ONE place that decides where a plant goes: line, kind, generation, then
// the population (season and place) and what has to be created for it. Shared
// by create, preview, edit parents, sowing and the Inventory's "Becomes".
internal sealed class PlacementPlanner
{
    private readonly AppDbContext _db;

    public PlacementPlanner(AppDbContext db)
    {
        _db = db;
    }

    public async Task<Plan> PlanAsync(ProjectScope scope, PlanInput input, bool track)
    {
        var projectId = scope.ProjectId;

        // A name that was sent is checked even when the plan ends up joining a
        // sibling line and does not use it.
        if (!string.IsNullOrWhiteSpace(input.NewLineName)) InputRules.ValidateLineName(input.NewLineName);

        // Every id is looked up with the project: a foreign id and an unknown
        // id give the same answer.
        var field = input.FieldId is null ? null : await scope.RequireFieldAsync(input.FieldId);
        var requested = input.PopulationId is null ? null : await scope.RequirePopulationAsync(input.PopulationId, track);

        var lines = await LineInfoLoader.LoadAsync(_db, projectId);
        var mother = await ResolveParentAsync(scope, input.MotherId);
        var father = await ResolveParentAsync(scope, input.FatherId);

        var siblings = await FindSiblingsAsync(projectId, mother, father, lines, input.EditingPlantId);

        var placement = PedigreeRules.Place(
            new PlacementRequest(input.MotherId, input.FatherId, mother, father, input.LineId, input.StartNewLine,
                input.NewLineName, input.EditingPlantId, input.EditingInFounders, siblings),
            lines);

        return await ResolveTargetAsync(scope, placement, mother, father, requested, field, input.Season, input.Year, track);
    }

    // The second half of a plan: the line and population a placement lands in
    // (an existing one to join, or nothing yet).
    public async Task<Plan> ResolveTargetAsync(
        ProjectScope scope, PlacementResult placement, ParentInfo? mother, ParentInfo? father,
        Population? requested, Field? field, string? season, short? year, bool track)
    {
        var projectId = scope.ProjectId;
        Line? line = null;
        Population? population = null;
        var fieldId = field?.Id;

        if (placement.LineId is { } lineId)
        {
            line = await scope.RequireLineAsync(lineId, track);
            char kind = placement.Kind;

            if (requested is not null && requested.LineId == line.Id
                && (requested.Kind is null || (requested.Kind == kind && requested.Generation == placement.Generation)))
            {
                population = requested;
            }
            else
            {
                population = await FindPopulationAsync(projectId, line.Id, kind, placement.Generation, season, year, fieldId, track)
                    ?? await FindPopulationAsync(projectId, line.Id, null, null, season, year, fieldId, track);
            }

            if (population is not null)
            {
                season = population.Season;
                year = population.Year;
                fieldId = population.FieldId;
            }
        }

        string? fieldName = fieldId is null ? null
            : field is not null && field.Id == fieldId ? field.Name
            : (await scope.FindFieldAsync(fieldId))?.Name;

        return new Plan
        {
            Placement = placement,
            Mother = mother,
            Father = father,
            Line = line,
            Population = population,
            Season = season,
            Year = year,
            FieldId = fieldId,
            FieldName = fieldName,
        };
    }

    // ---- batched placement (the Inventory's "Becomes", sowing) ----

    // Where the seedlings of every distinct (mother, father) pair go, with a
    // constant number of queries however many pairs there are: the lines (one
    // query, three with an explicit line), the parents (one), and, only when
    // some pair is not a same-line pair and the project has a line besides
    // Founders, the sibling data (two). A pair with a parent that is not in
    // the project has no entry. Nothing is tracked or written.
    public async Task<BatchPlacement> PlaceManyAsync(
        string projectId, IEnumerable<(string Mother, string Father)> pairs,
        int? lineId = null, bool startNewLine = false, string? newLineName = null)
    {
        var distinct = pairs.Distinct().ToList();
        var result = new Dictionary<(string Mother, string Father), PairPlacement>();
        var noLines = new Dictionary<int, LineInfo>();
        if (distinct.Count == 0) return new BatchPlacement(result, noLines);

        var plantIds = distinct.SelectMany(p => new[] { p.Mother, p.Father }).Distinct().ToList();
        var parents = (await _db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && plantIds.Contains(i.PlantId))
                .Select(i => new { i.PlantId, i.Tag, i.Population.LineId, i.Population.Kind, i.Population.Generation })
                .ToListAsync())
            .ToDictionary(i => i.PlantId,
                i => new ParentInfo(i.PlantId, i.Tag, i.LineId, i.Generation ?? 0, TagFormatter.Label(i.Kind ?? 'F', i.Generation ?? 0)),
                StringComparer.Ordinal);
        distinct = distinct.Where(p => parents.ContainsKey(p.Mother) && parents.ContainsKey(p.Father)).ToList();
        if (distinct.Count == 0) return new BatchPlacement(result, noLines);

        var lines = lineId is null
            ? await LineInfoLoader.LoadForPlacementAsync(_db, projectId)
            : await LineInfoLoader.LoadAsync(_db, projectId);

        IReadOnlyList<SiblingOriginRow>? origins = null;
        IReadOnlyList<SiblingPlantRow>? plants = null;
        var anyOtherLine = lines.Values.Any(l => !l.IsFounders);

        foreach (var (motherId, fatherId) in distinct)
        {
            var mother = parents[motherId];
            var father = parents[fatherId];

            IReadOnlyList<SiblingCandidate> siblings = Array.Empty<SiblingCandidate>();
            if (anyOtherLine && NeedsSiblings(mother, father, lines))
            {
                if (origins is null || plants is null) (origins, plants) = await LoadSiblingInputsAsync(projectId);
                siblings = SiblingsFor(mother, father, lines, origins, plants, null);
            }

            var placement = PedigreeRules.Place(
                new PlacementRequest(motherId, fatherId, mother, father, lineId, startNewLine, newLineName, null, false, siblings),
                lines);
            result[(motherId, fatherId)] = new PairPlacement(mother, father, placement);
        }
        return new BatchPlacement(result, lines);
    }

    // ---- siblings ----

    // Lines that already hold this cross (design section 2, "Sibling lines").
    // Project-scoped queries only; a same-line pair needs none of this.
    private async Task<IReadOnlyList<SiblingCandidate>> FindSiblingsAsync(
        string projectId, ParentInfo? mother, ParentInfo? father, Dictionary<int, LineInfo> lines, string? editingPlantId)
    {
        if (mother is null || father is null) return Array.Empty<SiblingCandidate>();
        if (!NeedsSiblings(mother, father, lines)) return Array.Empty<SiblingCandidate>();

        var (origins, plants) = await LoadSiblingInputsAsync(projectId);
        return SiblingsFor(mother, father, lines, origins, plants, editingPlantId);
    }

    private static bool NeedsSiblings(ParentInfo mother, ParentInfo father, IReadOnlyDictionary<int, LineInfo> lines)
    {
        if (!lines.TryGetValue(mother.LineId, out var motherLine) || !lines.TryGetValue(father.LineId, out var fatherLine))
        {
            return false;
        }
        return motherLine.IsFounders || fatherLine.IsFounders || mother.LineId != father.LineId;
    }

    private static IReadOnlyList<SiblingCandidate> SiblingsFor(
        ParentInfo mother, ParentInfo father, IReadOnlyDictionary<int, LineInfo> lines,
        IEnumerable<SiblingOriginRow> origins, IEnumerable<SiblingPlantRow> plants, string? editingPlantId)
    {
        var motherLine = lines[mother.LineId];
        var fatherLine = lines[father.LineId];
        var key = PairKey.Of(
            SiblingLines.KeyOf(motherLine.IsFounders, mother.LineId, mother.Label, mother.Tag),
            SiblingLines.KeyOf(fatherLine.IsFounders, father.LineId, father.Label, father.Tag),
            mother.PlantId == father.PlantId);
        return SiblingLines.Find(key, lines, origins, plants, editingPlantId);
    }

    private async Task<(IReadOnlyList<SiblingOriginRow> Origins, IReadOnlyList<SiblingPlantRow> Plants)> LoadSiblingInputsAsync(string projectId)
    {
        var origins = (await _db.LineOrigins.AsNoTracking()
                .Where(o => o.Line.ProjectId == projectId && o.Role != LineOrigin.RoleForkedFrom)
                .Select(o => new { o.LineId, o.Role, o.SourceLineId, o.SourceLabel, o.SourcePlantTag })
                .ToListAsync())
            .Select(o => new SiblingOriginRow(o.LineId, o.Role, o.SourceLineId, o.SourceLabel, o.SourcePlantTag))
            .ToList();

        var populations = await _db.Populations.AsNoTracking()
            .Where(p => p.ProjectId == projectId && p.Kind != null && p.Generation != null)
            .Select(p => new { p.Id, p.LineId, Kind = p.Kind!.Value, Generation = p.Generation!.Value })
            .ToDictionaryAsync(p => p.Id);
        var plants = (await _db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId)
                .Select(i => new { i.PlantId, i.Tag, i.PopulationId, i.MotherPlantId, i.FatherPlantId })
                .ToListAsync())
            .Where(i => populations.ContainsKey(i.PopulationId))
            .Select(i =>
            {
                var p = populations[i.PopulationId];
                return new SiblingPlantRow(i.PlantId, i.Tag, p.LineId, p.Generation, TagFormatter.Label(p.Kind, p.Generation), i.MotherPlantId, i.FatherPlantId);
            })
            .ToList();
        return (origins, plants);
    }

    private async Task<ParentInfo?> ResolveParentAsync(ProjectScope scope, string? plantId)
    {
        var plant = await scope.FindPlantAsync(plantId);
        if (plant is null) return null;
        var population = await scope.FindPopulationAsync(plant.PopulationId);
        if (population is null) return null;
        return new ParentInfo(plant.PlantId, plant.Tag, population.LineId, population.Generation ?? 0, LabelOf(population));
    }

    public Task<Population?> FindPopulationAsync(
        string projectId, int lineId, char? kind, int? generation, string? season, short? year, int? fieldId, bool track)
    {
        var query = track ? _db.Populations : _db.Populations.AsNoTracking();
        return query
            .Where(p => p.ProjectId == projectId && p.LineId == lineId && p.Kind == kind && p.Generation == generation
                && p.Season == season && p.Year == year && p.FieldId == fieldId)
            .OrderBy(p => p.Id)
            .FirstOrDefaultAsync();
    }

    // Adds what the plan needs that does not exist yet (a new line with its
    // origin rows, a population, or fills an empty one). The project always
    // comes from the plan's own project, never from a request.
    public (Line Line, Population Population) Materialize(string projectId, Plan plan, IEnumerable<string> takenCodes)
    {
        var placement = plan.Placement;
        var line = plan.Line;
        if (line is null)
        {
            line = new Line
            {
                ProjectId = projectId,
                Name = placement.NewLineName!,
                Code = LineCodes.From(placement.NewLineName, takenCodes),
            };
            _db.Lines.Add(line);
        }

        foreach (var origin in placement.Origins)
        {
            _db.LineOrigins.Add(new LineOrigin
            {
                Line = line,
                Role = origin.Role,
                SourceLineId = origin.SourceLineId,
                SourceLineName = origin.SourceLineName,
                SourceLabel = origin.SourceLabel,
                SourcePlantTag = origin.SourcePlantTag,
            });
        }

        var population = plan.Population;
        if (population is null)
        {
            population = new Population
            {
                ProjectId = projectId,
                Line = line,
                Kind = placement.Kind,
                Generation = placement.Generation,
                Season = plan.Season,
                Year = plan.Year,
                FieldId = plan.FieldId,
            };
            _db.Populations.Add(population);
        }
        else if (population.Kind is null)
        {
            population.Kind = placement.Kind;
            population.Generation = placement.Generation;
        }

        return (line, population);
    }

    public async Task EnsureStructureQuotaAsync(string projectId, Plan plan, PedigreeOptions options)
    {
        if (plan.Line is null)
        {
            if (await _db.Lines.CountAsync(l => l.ProjectId == projectId) >= options.MaxLinesPerProject)
            {
                throw Quota($"This project is at its limit of {options.MaxLinesPerProject} lines.");
            }
        }
        else if (plan.Population is null
            && await _db.Populations.CountAsync(p => p.ProjectId == projectId && p.LineId == plan.Line.Id) >= options.MaxPopulationsPerLine)
        {
            throw Quota($"This line is at its limit of {options.MaxPopulationsPerLine} populations.");
        }
    }

    public static PedigreeException Quota(string message) =>
        new(null, PedigreeCodes.QuotaExceeded, message);

    public static string LabelOf(Population population) =>
        TagFormatter.Label(population.Kind ?? 'F', population.Generation ?? 0);

    // Tags in this project that start with the line code (a custom tag can
    // look generated, so generation skips these).
    public async Task<HashSet<string>> TakenTagsAsync(string projectId, string lineCode)
    {
        var prefix = lineCode + "-";
        var tags = await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.Tag.StartsWith(prefix))
            .Select(i => i.Tag)
            .ToListAsync();
        return new HashSet<string>(tags, StringComparer.OrdinalIgnoreCase);
    }

    public async Task<List<string>> TakenCodesAsync(string projectId) =>
        await _db.Lines.AsNoTracking().Where(l => l.ProjectId == projectId).Select(l => l.Code).ToListAsync();
}
