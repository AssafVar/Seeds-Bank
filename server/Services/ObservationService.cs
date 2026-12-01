using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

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

    public async Task<List<ObservationDto>?> CreateAsync(string projectId, string plantId, CreateObservationsRequest request)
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

        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPlantAsync(plantId) is null) return null;

        // One query for every trait the request names; a trait of another
        // project or user is simply not in the answer.
        var traitIds = items.Select(i => i.TraitId).Distinct().ToList();
        var traits = (await _db.TraitDefinitions.AsNoTracking()
                .Include(t => t.Options)
                .Where(t => t.ProjectId == projectId && traitIds.Contains(t.Id))
                .ToListAsync())
            .ToDictionary(t => t.Id);
        if (traits.Count != traitIds.Count) return null;

        var today = UtcToday;
        var now = _time.GetUtcNow().UtcDateTime;
        var rows = new List<PlantObservation>(items.Count);
        for (var i = 0; i < items.Count; i++)
        {
            var item = items[i];
            var prefix = $"items[{i}]";
            var trait = traits[item.TraitId];
            if (trait.IsArchived)
            {
                throw PedigreeException.Conflict(prefix + ".traitId", PedigreeCodes.TraitArchived, "This trait is archived. Restore it to record values.");
            }

            var source = TraitValueRules.ValidateSource(item.Source, prefix + ".source");
            var date = TraitValueRules.ValidateDate(item.ObservedOn, prefix + ".observedOn", today);
            var note = TraitValueRules.ValidateNote(item.Note, prefix + ".note");
            var value = TraitValueRules.ReadValue(trait, item.Value, item.OptionId, prefix);

            rows.Add(new PlantObservation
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
                CreatedAt = now,
            });
        }

        // One SaveChanges is one transaction: all rows or none.
        await ServiceWrites.RunAsync(_db, 1, ServiceWrites.WriteConflict, async () =>
        {
            _db.PlantObservations.AddRange(rows);
            await ServiceWrites.TouchProjectAsync(_db, projectId, now);
            await _db.SaveChangesAsync();
            return true;
        });

        var labels = traits.Values.SelectMany(t => t.Options).ToDictionary(o => o.Id, o => o.Label);
        return rows.Select(o => ToDto(o, labels)).ToList();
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

        var source = request.Source is null ? observation.Source : TraitValueRules.ValidateSource(request.Source, "source");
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
            observation.Note = note;
            await ServiceWrites.TouchProjectAsync(_db, projectId, _time.GetUtcNow().UtcDateTime);
            await _db.SaveChangesAsync();
            return true;
        });

        var labels = trait.Options.ToDictionary(o => o.Id, o => o.Label);
        return ToDto(observation, labels);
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
    };
}

// The newest observation of every non-archived trait, for a page of plants:
// one query whatever the page size.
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
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId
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
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId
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
