using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Services;

// What a phone keeps to score one population without a connection: the plants' tags, the live traits with their
// options, and each plant's newest values. Scoring data only: no targets, no decisions, no emails, no storage
// keys, nothing of another project. A fixed number of queries whatever the page size.
public class OfflineBundleService : IOfflineBundleService
{
    public const int MaxPageSize = 500;

    private readonly AppDbContext _db;
    private readonly TimeProvider _time;

    public OfflineBundleService(AppDbContext db) : this(db, TimeProvider.System)
    {
    }

    public OfflineBundleService(AppDbContext db, TimeProvider time)
    {
        _db = db;
        _time = time;
    }

    public async Task<OfflineBundleDto?> GetBundleAsync(string projectId, int populationId, int page, int pageSize)
    {
        var population = await _db.Populations.AsNoTracking()
            .Where(p => p.ProjectId == projectId && p.Id == populationId)
            .Select(p => new { p.Id, p.Kind, p.Generation, p.Season, p.Year, FieldName = p.Field == null ? null : p.Field.Name })
            .FirstOrDefaultAsync();
        if (population is null) return null;

        var p = Math.Clamp(page, 1, InputRules.MaxPage);
        var size = Math.Clamp(pageSize, 1, MaxPageSize);

        var traits = await _db.TraitDefinitions.AsNoTracking()
            .Include(t => t.Options)
            .Where(t => t.ProjectId == projectId && !t.IsArchived)
            .OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id)
            .ToListAsync();

        var query = _db.ProjectItems.AsNoTracking().Where(i => i.ProjectId == projectId && i.PopulationId == populationId);
        var total = await query.CountAsync();
        var plants = await query
            .OrderBy(i => i.Tag).ThenBy(i => i.PlantId)
            .Skip((p - 1) * size)
            .Take(size)
            .Select(i => new { i.PlantId, i.Tag, i.RowVersion })
            .ToListAsync();

        var ids = plants.Select(x => x.PlantId).ToList();
        var latest = await LatestValues.LoadAsync(_db, projectId, ids);
        var photos = await PhotoSummaries.LoadAsync(_db, projectId, ids);
        var label = TagFormatter.Label(population.Kind ?? 'F', population.Generation ?? 0);

        return new OfflineBundleDto
        {
            ServerTime = _time.GetUtcNow().UtcDateTime,
            ProjectId = projectId,
            Population = new OfflinePopulationDto
            {
                Id = population.Id,
                Label = label,
                Name = PopulationNames.Name(population.Season, population.Year, population.FieldName),
            },
            Traits = traits.Select(t => new OfflineTraitDto
            {
                Id = t.Id,
                Name = t.Name,
                Type = t.Type,
                Unit = t.Unit,
                Min = t.MinValue is { } lo ? TraitValueRules.Normalize(lo) : null,
                Max = t.MaxValue is { } hi ? TraitValueRules.Normalize(hi) : null,
                DisplayOrder = t.DisplayOrder,
                Options = t.Options.OrderBy(o => o.Position).ThenBy(o => o.Id)
                    .Select(o => new OfflineTraitOptionDto { Id = o.Id, Label = o.Label, Position = o.Position }).ToList(),
            }).ToList(),
            Plants = new PagedResultDto<OfflinePlantDto>
            {
                Items = plants.Select(x => new OfflinePlantDto
                {
                    PlantId = x.PlantId,
                    Tag = x.Tag,
                    Label = label,
                    Version = x.RowVersion,
                    Traits = latest.GetValueOrDefault(x.PlantId) ?? new List<LatestValueDto>(),
                    PhotoCount = photos.GetValueOrDefault(x.PlantId, PhotoSummaries.None).Count,
                }).ToList(),
                TotalCount = total,
                Page = p,
                PageSize = size,
            },
        };
    }
}
