using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Services;

public class PlantService : IPlantService
{
    private const int MaxCount = 500;
    private const int TagRetries = 6;

    private readonly AppDbContext _db;
    private readonly ILineService _lines;
    private readonly PedigreeOptions _options;
    private readonly PlacementPlanner _planner;
    private readonly IPhotoObjectCleaner _photoCleaner;
    private readonly PlantCreator _creator;

    public PlantService(AppDbContext db, ILineService lines, IOptions<PedigreeOptions> options,
        IPhotoObjectCleaner photoCleaner)
    {
        _photoCleaner = photoCleaner;
        _db = db;
        _lines = lines;
        _options = options.Value;
        _planner = new PlacementPlanner(db);
        _creator = new PlantCreator(db, _planner);
    }

    // ---- reads ----

    public async Task<PagedResultDto<PlantDto>> GetPlantsAsync(string projectId, PlantListQuery query)
    {
        var filtered = Filter(projectId, query.Q, query.LineId, query.PopulationId, query.ParentId, query.LatestOnly);
        var (page, pageSize, skip) = InputRules.ClampPaging(query.Page, query.PageSize);

        var total = await filtered.CountAsync();
        var items = await filtered
            .Include(i => i.Population)
            .OrderBy(i => i.Tag)
            .Skip((int)skip) // at most 100000 x 100, fits an int
            .Take(pageSize)
            .ToListAsync();

        return new PagedResultDto<PlantDto>
        {
            Items = await ToDtosAsync(projectId, items),
            TotalCount = total,
            Page = page,
            PageSize = pageSize,
        };
    }

    public async Task<PlantCountsDto> GetCountsAsync(string projectId, PlantCountsQuery query)
    {
        var filtered = Filter(projectId, query.Q, query.LineId, null, null, query.LatestOnly);
        var rows = await filtered
            .GroupBy(i => new { i.PopulationId, i.Population.LineId })
            .Select(g => new { g.Key.PopulationId, g.Key.LineId, Count = g.Count() })
            .ToListAsync();

        return new PlantCountsDto
        {
            Total = rows.Sum(r => r.Count),
            Lines = rows.GroupBy(r => r.LineId)
                .Select(g => new LineCountDto { LineId = g.Key, Count = g.Sum(r => r.Count) })
                .OrderBy(l => l.LineId).ToList(),
            Populations = rows
                .Select(r => new PopulationCountDto { PopulationId = r.PopulationId, Count = r.Count })
                .OrderBy(p => p.PopulationId).ToList(),
        };
    }

    public async Task<PlantDto?> GetPlantAsync(string projectId, string plantId)
    {
        var plant = await _db.ProjectItems.AsNoTracking()
            .Include(i => i.Population)
            .FirstOrDefaultAsync(i => i.ProjectId == projectId && i.PlantId == plantId);
        return plant is null ? null : (await ToDtosAsync(projectId, new List<ProjectItem> { plant }))[0];
    }

    // Every aggregate and list starts from this project's plants; a line,
    // population or parent id of another project simply matches nothing.
    private IQueryable<ProjectItem> Filter(
        string projectId, string? q, int? lineId, int? populationId, string? parentId, bool latestOnly)
    {
        var search = InputRules.ValidateSearch(q);
        var query = _db.ProjectItems.AsNoTracking().Where(i => i.ProjectId == projectId);

        if (lineId is not null) query = query.Where(i => i.Population.LineId == lineId);
        if (populationId is not null) query = query.Where(i => i.PopulationId == populationId);
        if (!string.IsNullOrWhiteSpace(parentId))
        {
            var parent = parentId.Trim();
            query = query.Where(i => i.MotherPlantId == parent || i.FatherPlantId == parent);
        }
        if (latestOnly)
        {
            query = query.Where(i => i.Population.Line.IsFounders
                || i.Population.Generation == _db.Populations
                    .Where(p => p.LineId == i.Population.LineId)
                    .Max(p => p.Generation));
        }
        if (search is not null)
        {
            var pattern = InputRules.LikeContains(search);
            var esc = InputRules.LikeEscape;
            query = query.Where(i => EF.Functions.Like(i.Tag, pattern, esc));
        }

        return query;
    }

    // ---- preview (read-only) ----

    public async Task<PlacementPreviewDto> PreviewAsync(string projectId, PlacementPreviewQuery query)
    {
        var scope = new ProjectScope(_db, projectId);
        var input = new PlanInput(
            Id(query.MotherPlantId), Id(query.FatherPlantId), query.LineId, query.StartNewLine, query.NewLineName,
            InputRules.ValidateSeason(query.Season), InputRules.ValidateYear(query.Year), query.FieldId, query.PopulationId);

        // Nothing here saves or adds: no row, no counter change, no
        // population created or adopted.
        var plan = await _planner.PlanAsync(scope, input, track: false);
        var placement = plan.Placement;

        string code;
        bool isFounders;
        int startSeq;
        if (plan.Line is not null)
        {
            code = plan.Line.Code;
            isFounders = plan.Line.IsFounders;
            startSeq = plan.Line.NextSeq;
        }
        else
        {
            code = LineCodes.From(placement.NewLineName, await _planner.TakenCodesAsync(projectId));
            isFounders = false;
            startSeq = 1;
        }

        var taken = await _planner.TakenTagsAsync(projectId, code);
        var (tag, _) = TagFormatter.NextFree(code, isFounders, placement.Kind, placement.Generation, startSeq, taken.Contains);

        var plantCount = plan.Population is null
            ? 0
            : await _db.ProjectItems.CountAsync(i => i.ProjectId == projectId && i.PopulationId == plan.Population.Id);

        return new PlacementPreviewDto
        {
            IsSelf = placement.IsSelf,
            StartsNewLine = placement.StartsNewLine,
            ForcedNewLine = placement.ForcedNewLine,
            AllowedLineChoices = placement.Choices
                .Select(c => new LineChoiceDto { LineId = c.LineId, Name = c.Name, IsNew = c.IsNew }).ToList(),
            Line = new PreviewLineDto { Id = plan.Line?.Id, Name = plan.Line?.Name ?? placement.NewLineName ?? string.Empty },
            Label = TagFormatter.Label(placement.Kind, placement.Generation),
            SuggestedTag = tag,
            Population = new PreviewPopulationDto
            {
                Action = plan.Population is null ? "creates" : "joins",
                Name = PopulationNames.Name(plan.Season, plan.Year, plan.FieldName),
                PlantCount = plantCount,
            },
        };
    }

    // ---- create ----

    public Task<CreatePlantsResponse> CreateAsync(string projectId, CreatePlantsRequest request)
    {
        if (request.Count < 1 || request.Count > MaxCount)
        {
            throw new PedigreeException("count", PedigreeCodes.InvalidInput, "Count must be between 1 and 500.");
        }

        var customTag = string.IsNullOrWhiteSpace(request.Tag) ? null : InputRules.ValidateTag(request.Tag.Trim());
        if (customTag is not null && request.Count != 1)
        {
            throw new PedigreeException("count", PedigreeCodes.InvalidInput, "A custom tag works for one plant at a time.");
        }

        var input = new PlanInput(
            Id(request.MotherPlantId), Id(request.FatherPlantId), request.LineId, request.StartNewLine, request.NewLineName,
            InputRules.ValidateSeason(request.Season), InputRules.ValidateYear(request.Year), request.FieldId, request.PopulationId);

        // A lost race on the line's tag counter or on a unique index retries
        // from scratch; the fixed-text 409 is the last resort.
        return ServiceWrites.RunAsync(_db, TagRetries, ServiceWrites.WriteConflict, async () =>
        {
            var scope = new ProjectScope(_db, projectId);
            var plan = await _planner.PlanAsync(scope, input, track: true);

            var existing = await _db.ProjectItems.CountAsync(i => i.ProjectId == projectId);
            if (existing + request.Count > _options.MaxPlantsPerProject)
            {
                throw PlacementPlanner.Quota($"This project is at its limit of {_options.MaxPlantsPerProject} plants.");
            }
            await _planner.EnsureStructureQuotaAsync(projectId, plan, _options);

            if (customTag is not null && await TagExistsAsync(projectId, customTag))
            {
                throw PedigreeException.Conflict(PedigreeFields.Tag, PedigreeCodes.TagTaken,
                    $"The tag {customTag} is already used in this project.");
            }

            var (line, population, created) = await _creator.CreateAsync(projectId, plan,
                new[] { new PlantSegment(plan.Mother, plan.Father, request.Count) }, customTag, callerOwnsTransaction: false);

            // Built from what was just written: no re-read of the new plants and
            // no lookup of parents or children (a new plant has none).
            ParentRefDto? ParentRef(ParentInfo? parent) =>
                parent is null ? null : new ParentRefDto { PlantId = parent.PlantId, Tag = parent.Tag, Removed = false };
            var plants = created.Select(c => new PlantDto
            {
                PlantId = c.PlantId,
                Tag = c.Tag,
                ProjectId = projectId,
                LineId = line.Id,
                PopulationId = population.Id,
                Kind = population.Kind?.ToString(),
                Generation = population.Generation ?? 0,
                Label = LabelOf(population),
                Mother = ParentRef(plan.Mother),
                Father = ParentRef(plan.Father),
                IsSelf = plan.Mother is not null && plan.Mother.PlantId == plan.Father?.PlantId,
                ChildCount = 0,
                Version = c.RowVersion,
                CreatedAt = c.CreatedAt,
            }).ToList();
            return new CreatePlantsResponse
            {
                Plants = plants,
                Line = (await _lines.GetLineAsync(projectId, line.Id))!,
            };
        });
    }

    // The version goes up once per write. The client's version is the
    // original value, so a stale or forged one fails at the database too.
    private void Bump(ProjectItem plant, int clientVersion)
    {
        _db.Entry(plant).Property(p => p.RowVersion).OriginalValue = clientVersion;
        plant.RowVersion = clientVersion + 1;
    }

    // ---- update parents ----

    public async Task<UpdateParentsResponse?> UpdateParentsAsync(string projectId, string plantId, UpdateParentsRequest request)
    {
        var scope = new ProjectScope(_db, projectId);
        var plant = await scope.FindPlantAsync(plantId, track: true);
        if (plant is null) return null;
        if (plant.RowVersion != request.Version) throw ServiceWrites.VersionConflict();

        var current = await scope.FindPopulationAsync(plant.PopulationId, track: true)
            ?? throw PedigreeException.PopulationNotFound();
        var currentLine = await scope.RequireLineAsync(current.LineId);

        var previousLabel = LabelOf(current);
        var previousLineId = current.LineId;
        var previousPopulationId = current.Id;
        var previousMother = plant.MotherPlantId;
        var previousFather = plant.FatherPlantId;

        var input = new PlanInput(
            Id(request.MotherPlantId), Id(request.FatherPlantId), request.LineId, request.StartNewLine, request.NewLineName,
            current.Season, current.Year, current.FieldId, null, plantId, currentLine.IsFounders);

        var descendants = 0;
        var response = await ServiceWrites.RunAsync(_db, 1, ServiceWrites.VersionConflict, async () =>
        {
            var plan = await _planner.PlanAsync(scope, input, track: true);

            var edges = await scope.LoadParentEdgesAsync();
            PedigreeRules.EnsureNotDescendant(plantId, plan.Mother!, plan.Father!, edges,
                _options.MaxAncestorDepth, _options.MaxAncestorNodes);
            descendants = CountDescendants(edges, plantId);

            await _planner.EnsureStructureQuotaAsync(projectId, plan, _options);
            var (line, population) = _planner.Materialize(projectId, plan,
                plan.Line is null ? await _planner.TakenCodesAsync(projectId) : Array.Empty<string>());

            // A decision belongs to the plant in its population: when the plant
            // moves, its decisions for the old population go first (the database
            // also refuses a move that would leave one behind), in the same
            // transaction as the plant UPDATE.
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            if (population.Id != previousPopulationId)
            {
                if (_db.Database.IsRelational())
                {
                    await _db.SelectionDecisions
                        .Where(d => d.ProjectId == projectId && d.PlantId == plantId && d.PopulationId == previousPopulationId)
                        .ExecuteDeleteAsync();
                }
                else
                {
                    _db.SelectionDecisions.RemoveRange(_db.SelectionDecisions
                        .Where(d => d.ProjectId == projectId && d.PlantId == plantId && d.PopulationId == previousPopulationId));
                }
            }

            // The tag never changes; only parents, placement and version do.
            plant.Population = population;
            plant.MotherPlantId = plan.Mother!.PlantId;
            plant.FatherPlantId = plan.Father!.PlantId;
            plant.MotherRemovedTag = null;
            plant.FatherRemovedTag = null;
            Bump(plant, request.Version);
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            await _db.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
            return line.Id;
        });

        return new UpdateParentsResponse
        {
            Plant = (await GetPlantAsync(projectId, plantId))!,
            PreviousLabel = previousLabel,
            PreviousLineId = previousLineId,
            PreviousPopulationId = previousPopulationId,
            PreviousMotherPlantId = previousMother,
            PreviousFatherPlantId = previousFather,
            DescendantCount = descendants,
            Line = (await _lines.GetLineAsync(projectId, response))!,
        };
    }

    // All plants below `plantId`, counted over the project's own edges.
    private static int CountDescendants(IReadOnlyDictionary<string, AncestorWalk.Edge> edges, string plantId)
    {
        var children = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var (id, edge) in edges)
        {
            foreach (var parent in new[] { edge.Mother, edge.Father }.Where(p => p is not null).Distinct())
            {
                if (!children.TryGetValue(parent!, out var list)) children[parent!] = list = new List<string>();
                list.Add(id);
            }
        }

        var seen = new HashSet<string>(StringComparer.Ordinal) { plantId };
        var queue = new Queue<string>();
        queue.Enqueue(plantId);
        while (queue.Count > 0)
        {
            if (!children.TryGetValue(queue.Dequeue(), out var kids)) continue;
            foreach (var kid in kids)
            {
                if (seen.Add(kid)) queue.Enqueue(kid);
            }
        }

        return seen.Count - 1;
    }

    // ---- delete ----

    public async Task<DeletePlantResult> DeleteAsync(string projectId, string plantId, bool confirm)
    {
        var scope = new ProjectScope(_db, projectId);

        // Everything is read inside the retry body, so a pollination recorded
        // for this plant while we work (the database then refuses the delete)
        // is found on the next attempt instead of ending in a conflict.
        var photoKeys = new List<string>();
        var result = await ServiceWrites.RunAsync(_db, TagRetries, ServiceWrites.WriteConflict, async () =>
        {
            var plant = await scope.FindPlantAsync(plantId, track: true);
            if (plant is null) return new DeletePlantResult(DeletePlantStatus.NotFound, 0);

            // Children are looked up inside this project only.
            var children = await _db.ProjectItems
                .Where(i => i.ProjectId == projectId && i.PlantId != plantId
                    && (i.MotherPlantId == plantId || i.FatherPlantId == plantId))
                .ToListAsync();
            if (children.Count > 0 && !confirm)
            {
                return new DeletePlantResult(DeletePlantStatus.HasChildren, children.Count);
            }

            // Pollinations that use this plant as a parent (a foreign key refuses the delete otherwise).
            var pollinations = await _db.Pollinations
                .Where(p => p.ProjectId == projectId && (p.MotherPlantId == plantId || p.FatherPlantId == plantId))
                .ToListAsync();

            // One SaveChanges: the children lose the link and keep the tag it
            // had, then the plant goes. Empty populations stay.
            foreach (var child in children)
            {
                if (child.MotherPlantId == plantId)
                {
                    child.MotherPlantId = null;
                    child.MotherRemovedTag = plant.Tag;
                }
                if (child.FatherPlantId == plantId)
                {
                    child.FatherPlantId = null;
                    child.FatherRemovedTag = plant.Tag;
                }
                child.RowVersion++;
            }

            // Pollinations keep the tag as text, in the same save as the delete
            // (EF orders these updates before the plant's DELETE).
            foreach (var pollination in pollinations)
            {
                if (pollination.MotherPlantId == plantId)
                {
                    pollination.MotherPlantId = null;
                    pollination.MotherRemovedTag = plant.Tag;
                }
                if (pollination.FatherPlantId == plantId)
                {
                    pollination.FatherPlantId = null;
                    pollination.FatherRemovedTag = plant.Tag;
                }
                pollination.RowVersion++;
            }

            // The database cascades the plant's decisions; the in-memory test
            // provider has no cascade for untracked rows.
            if (!_db.Database.IsRelational())
            {
                _db.SelectionDecisions.RemoveRange(_db.SelectionDecisions.Where(d => d.ProjectId == projectId && d.PlantId == plantId));
                _db.PlantPhotos.RemoveRange(_db.PlantPhotos.Where(p => p.ProjectId == projectId && p.PlantId == plantId));
            }

            // The database cascades the plant's photo rows; remember where their pictures are.
            photoKeys.Clear();
            photoKeys.AddRange((await _db.PlantPhotos.AsNoTracking()
                    .Where(p => p.ProjectId == projectId && p.PlantId == plantId)
                    .Select(p => new { p.ObjectKey, p.ThumbKey }).ToListAsync())
                .SelectMany(p => new[] { p.ObjectKey, p.ThumbKey }));
            _db.ProjectItems.Remove(plant);
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            await _db.SaveChangesAsync();
            return new DeletePlantResult(DeletePlantStatus.Deleted, children.Count);
        });

        // The plant and its photo rows are gone; the pictures follow, best effort. (Cleanup that survives a
        // failure here is the storage outbox of server PR 2.)
        if (result.Status == DeletePlantStatus.Deleted && photoKeys.Count > 0)
        {
            await _photoCleaner.DeleteAsync(photoKeys);
        }
        return result;
    }

    // ---- helpers ----

    private static string? Id(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static string LabelOf(Population population) => PlacementPlanner.LabelOf(population);

    private Task<bool> TagExistsAsync(string projectId, string tag)
    {
        var lower = tag.ToLower();
        return _db.ProjectItems.AnyAsync(i => i.ProjectId == projectId && i.Tag.ToLower() == lower);
    }

    private async Task<List<PlantDto>> LoadDtosAsync(string projectId, IReadOnlyCollection<string> plantIds)
    {
        var plants = await _db.ProjectItems.AsNoTracking()
            .Include(i => i.Population)
            .Where(i => i.ProjectId == projectId && plantIds.Contains(i.PlantId))
            .OrderBy(i => i.Tag)
            .ToListAsync();
        return await ToDtosAsync(projectId, plants);
    }

    // Parent tags and child counts come from two queries for the whole page.
    private async Task<List<PlantDto>> ToDtosAsync(string projectId, IReadOnlyList<ProjectItem> items)
    {
        if (items.Count == 0) return new List<PlantDto>();

        var parentIds = items
            .SelectMany(i => new[] { i.MotherPlantId, i.FatherPlantId })
            .Where(id => id is not null).Select(id => id!).Distinct().ToList();
        var parentTags = parentIds.Count == 0
            ? new Dictionary<string, string>()
            : await _db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && parentIds.Contains(i.PlantId))
                .ToDictionaryAsync(i => i.PlantId, i => i.Tag);

        var ids = items.Select(i => i.PlantId).ToList();
        // Two simple queries, one per parent index, instead of one OR.
        var byMother = await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && ids.Contains(i.MotherPlantId!))
            .Select(i => new { i.PlantId, i.MotherPlantId, i.FatherPlantId })
            .ToListAsync();
        var byFather = await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && ids.Contains(i.FatherPlantId!))
            .Select(i => new { i.PlantId, i.MotherPlantId, i.FatherPlantId })
            .ToListAsync();
        var childRows = byMother.Concat(byFather).DistinctBy(r => r.PlantId).ToList();
        var childCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var row in childRows)
        {
            foreach (var parent in new[] { row.MotherPlantId, row.FatherPlantId }.Where(p => p is not null).Distinct())
            {
                childCounts[parent!] = childCounts.GetValueOrDefault(parent!) + 1;
            }
        }

        var latest = await LatestValues.LoadAsync(db: _db, projectId, ids);

        ParentRefDto? Ref(string? id, string? removedTag) =>
            id is not null
                ? new ParentRefDto { PlantId = id, Tag = parentTags.GetValueOrDefault(id) ?? "(unknown)", Removed = false }
                : removedTag is not null
                    ? new ParentRefDto { PlantId = null, Tag = removedTag, Removed = true }
                    : null;

        return items.Select(i => new PlantDto
        {
            PlantId = i.PlantId,
            Tag = i.Tag,
            ProjectId = i.ProjectId,
            LineId = i.Population.LineId,
            PopulationId = i.PopulationId,
            Kind = i.Population.Kind?.ToString(),
            Generation = i.Population.Generation ?? 0,
            Label = LabelOf(i.Population),
            Mother = Ref(i.MotherPlantId, i.MotherRemovedTag),
            Father = Ref(i.FatherPlantId, i.FatherRemovedTag),
            IsSelf = i.MotherPlantId is not null && i.MotherPlantId == i.FatherPlantId,
            ChildCount = childCounts.GetValueOrDefault(i.PlantId),
            Traits = latest.GetValueOrDefault(i.PlantId) ?? new List<LatestValueDto>(),
            Version = i.RowVersion,
            CreatedAt = i.CreatedAt,
        }).ToList();
    }
}
