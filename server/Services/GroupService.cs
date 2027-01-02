using System.Globalization;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Selection;

namespace SeedsBank.Server.Services;

public class GroupService : IGroupService
{
    public const int MaxTraits = 6;
    public const int MaxGroups = 200;
    public const int MaxPreview = 8;
    public const int DefaultPageSize = 50;
    public const int MaxPageSize = 100;
    public const string UnsureKey = "unsure";
    public const string OtherKey = "other";
    private const int MaxTraitIdsLength = 100;
    private const int MaxKeyLength = 100;
    private const int MaxDigits = 9;

    private readonly AppDbContext _db;

    public GroupService(AppDbContext db)
    {
        _db = db;
    }

    private sealed record PlantRef(string PlantId, string Tag);

    // Who is in which group, for one population and one set of traits.
    private sealed class Grouping
    {
        public List<TraitDefinition> AllTraits = new();
        public List<TraitDefinition> Chosen = new();
        public List<PlantRef> Plants = new();
        public Dictionary<string, List<PlantRef>> ByKey = new(StringComparer.Ordinal);
        public List<PlantRef> Unsure = new();
        public Dictionary<int, int> MissingByTrait = new();
        public Dictionary<string, GroupValues.Row> Rows = new(StringComparer.Ordinal);   // "plantId|traitId"
        public HashSet<string> AllConfirmed = new(StringComparer.Ordinal);
        // The keys kept as their own group, biggest first, and the rest (merged into "other").
        public List<string> TopKeys = new();
        public HashSet<string> MergedKeys = new(StringComparer.Ordinal);
    }

    // ---- summary ----

    public async Task<GroupsDto?> GetGroupsAsync(string projectId, int populationId, string? traitIds)
    {
        var requested = ParseTraitIds(traitIds);   // before any query
        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return null;

        var g = await BuildAsync(projectId, populationId, requested);

        var photos = await NewestPhotosOfPopulationAsync(projectId, populationId);
        var decisions = await DecisionsAsync(projectId, populationId, null);
        var scoring = await ScoringAsync(projectId, populationId);

        var dto = new GroupsDto
        {
            PopulationId = populationId,
            TraitIds = g.Chosen.Select(t => t.Id).ToList(),
            Traits = g.AllTraits.Select(t => new GroupTraitDto
            {
                Id = t.Id, Name = t.Name, Type = t.Type, LessReliable = t.AiLessReliable,
                Selected = g.Chosen.Any(c => c.Id == t.Id),
                Options = t.Options.OrderBy(o => o.Position).ThenBy(o => o.Id).Select(o => new GroupTraitOptionDto { Id = o.Id, Label = o.Label }).ToList(),
            }).ToList(),
            TotalPlants = g.Plants.Count,
            WithPhotos = g.Plants.Count(p => photos.ContainsKey(p.PlantId)),
            Scoring = scoring,
            Truncated = g.MergedKeys.Count > 0,
        };

        foreach (var key in g.TopKeys)
        {
            var members = g.ByKey[key];
            dto.Groups.Add(new GroupDto
            {
                Key = key,
                Values = ValuesOfKey(g, members[0]),
                PlantCount = members.Count,
                ConfirmedCount = members.Count(m => g.AllConfirmed.Contains(m.PlantId)),
                PreviewPhotoIds = Preview(members, photos),
                DecisionCounts = CountDecisions(members, decisions),
            });
        }
        if (g.MergedKeys.Count > 0)
        {
            var merged = g.MergedKeys.SelectMany(k => g.ByKey[k]).OrderBy(p => p.Tag, StringComparer.Ordinal).ThenBy(p => p.PlantId, StringComparer.Ordinal).ToList();
            dto.Groups.Add(new GroupDto
            {
                Key = OtherKey,
                IsOther = true,
                PlantCount = merged.Count,
                ConfirmedCount = merged.Count(m => g.AllConfirmed.Contains(m.PlantId)),
                PreviewPhotoIds = Preview(merged, photos),
                DecisionCounts = CountDecisions(merged, decisions),
            });
        }

        dto.Unsure = new UnsureGroupDto
        {
            PlantCount = g.Unsure.Count,
            PreviewPhotoIds = Preview(g.Unsure, photos),
            DecisionCounts = CountDecisions(g.Unsure, decisions),
            MissingByTrait = g.Chosen.Select(t => new GroupMissingDto { TraitId = t.Id, PlantCount = g.MissingByTrait.GetValueOrDefault(t.Id) }).ToList(),
        };
        return dto;
    }

    // ---- members ----

    public async Task<PagedResultDto<GroupPlantDto>?> GetGroupPlantsAsync(
        string projectId, int populationId, string? traitIds, string? key, int page, int pageSize)
    {
        var requested = ParseTraitIds(traitIds);   // before any query
        var keyText = key?.Trim();
        if (string.IsNullOrEmpty(keyText) || keyText.Length > MaxKeyLength)
            throw Bad("key", "Send the key of a group.");
        var pairs = keyText is UnsureKey or OtherKey ? null : ParseKey(keyText);

        var scope = new ProjectScope(_db, projectId);
        if (await scope.FindPopulationAsync(populationId) is null) return null;

        var g = await BuildAsync(projectId, populationId, requested);

        List<PlantRef> members;
        if (keyText == UnsureKey) members = g.Unsure;
        else if (keyText == OtherKey) members = g.MergedKeys.SelectMany(k => g.ByKey[k]).ToList();
        else
        {
            CheckKeyAgainstTraits(g, pairs!);
            members = g.ByKey.GetValueOrDefault(keyText) ?? new List<PlantRef>();
        }
        members = members.OrderBy(p => p.Tag, StringComparer.Ordinal).ThenBy(p => p.PlantId, StringComparer.Ordinal).ToList();

        var p = Math.Clamp(page, 1, InputRules.MaxPage);
        var size = Math.Clamp(pageSize, 1, MaxPageSize);
        var slice = members.Skip((p - 1) * size).Take(size).ToList();
        var ids = slice.Select(m => m.PlantId).ToList();

        // The page's own reads: values with the AI detail, photos, decisions. Constant number of queries.
        var detail = await GroupValues.LoadAsync(_db, projectId, populationId, g.Chosen.Select(t => t.Id).ToList(), ids, withAiDetail: true);
        var byPlant = detail.ToLookup(r => r.PlantId, StringComparer.Ordinal);
        var photos = ids.Count == 0 ? new Dictionary<string, Guid>() : await NewestPhotosOfPlantsAsync(projectId, ids);
        var decisions = ids.Count == 0 ? new Dictionary<string, string>() : await DecisionsAsync(projectId, populationId, ids);

        var result = new PagedResultDto<GroupPlantDto> { TotalCount = members.Count, Page = p, PageSize = size };
        foreach (var m in slice)
        {
            var dto = new GroupPlantDto
            {
                PlantId = m.PlantId, Tag = m.Tag,
                ThumbPhotoId = photos.TryGetValue(m.PlantId, out var photo) ? photo : null,
                Decision = decisions.GetValueOrDefault(m.PlantId),
            };
            foreach (var trait in g.Chosen)
            {
                var row = byPlant[m.PlantId].FirstOrDefault(r => r.TraitId == trait.Id);
                var value = new GroupPlantValueDto { TraitId = trait.Id };
                if (row is not null && ValueOf(row) is { } v)
                {
                    value.Value = v;
                    value.Label = LabelOf(trait, v);
                    value.Confirmed = row.Confirmed;
                    value.ObservationId = row.ObservationId;
                    value.AiConfidence = row.AiConfidence;
                    value.AiReason = row.AiReason;
                }
                dto.Values.Add(value);
            }
            result.Items.Add(dto);
        }
        return result;
    }

    // ---- parameters ----

    // "1,2,3": at most 6 ids, digits only, no query made. Null or empty means "the default traits". Repeats are dropped.
    private static List<int>? ParseTraitIds(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        if (raw.Length > MaxTraitIdsLength) throw Bad("traitIds", "Too many traits.", PedigreeCodes.TooManyTraits);
        var ids = new List<int>();
        foreach (var part in raw.Split(','))
        {
            var text = part.Trim();
            if (text.Length is 0 or > MaxDigits || !int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out var id) || id <= 0)
                throw Bad("traitIds", "Send trait ids separated by commas.");
            if (!ids.Contains(id)) ids.Add(id);
            if (ids.Count > MaxTraits) throw Bad("traitIds", $"Group by at most {MaxTraits} traits.", PedigreeCodes.TooManyTraits);
        }
        return ids;
    }

    // "4:12,5:1": trait id and value pairs, digits only, at most 6.
    private static List<(int TraitId, int Value)> ParseKey(string key)
    {
        var parts = key.Split(',');
        if (parts.Length > MaxTraits) throw Bad("key", "That key is not valid.");
        var pairs = new List<(int, int)>();
        foreach (var part in parts)
        {
            var bits = part.Split(':');
            if (bits.Length != 2 || !IsNumber(bits[0], out var trait) || !IsNumber(bits[1], out var value))
                throw Bad("key", "That key is not valid.");
            pairs.Add((trait, value));
        }
        return pairs;
    }

    private static bool IsNumber(string text, out int value)
    {
        value = 0;
        return text.Length is >= 1 and <= MaxDigits && int.TryParse(text, NumberStyles.None, CultureInfo.InvariantCulture, out value);
    }

    // The key must name exactly the chosen traits, in order, with a value each of them can have.
    private static void CheckKeyAgainstTraits(Grouping g, List<(int TraitId, int Value)> pairs)
    {
        if (pairs.Count != g.Chosen.Count) throw Bad("key", "That key does not match the traits.");
        for (var i = 0; i < pairs.Count; i++)
        {
            var trait = g.Chosen[i];
            var (traitId, value) = pairs[i];
            var ok = traitId == trait.Id && (trait.Type == TraitTypes.Boolean ? value is 0 or 1 : trait.Options.Any(o => o.Id == value));
            if (!ok) throw Bad("key", "That key does not match the traits.");
        }
    }

    private static PedigreeException Bad(string field, string message, string code = PedigreeCodes.InvalidInput) =>
        new(field, code, message);

    // ---- grouping ----

    private async Task<Grouping> BuildAsync(string projectId, int populationId, List<int>? requested)
    {
        var g = new Grouping();

        g.AllTraits = await _db.TraitDefinitions.AsNoTracking().Include(t => t.Options)
            .Where(t => t.ProjectId == projectId && t.AiSuggest && !t.IsArchived)
            .OrderBy(t => t.DisplayOrder).ThenBy(t => t.Id).ToListAsync();

        if (requested is null)
        {
            // Only the traits some plant here has a value for: one the AI scored in another population of the project
            // would make every plant here unsure. With no value at all yet, all of them (everything waits in unsure).
            var reliable = g.AllTraits.Where(t => !t.AiLessReliable).ToList();
            var used = await GroupValues.TraitsWithValuesAsync(_db, projectId, populationId, reliable.Select(t => t.Id).ToList());
            g.Chosen = (used.Count == 0 ? reliable : reliable.Where(t => used.Contains(t.Id))).Take(MaxTraits).ToList();
        }
        else
        {
            foreach (var id in requested)
            {
                var trait = g.AllTraits.FirstOrDefault(t => t.Id == id);
                if (trait is null) throw await TraitProblemAsync(projectId, id);
                g.Chosen.Add(trait);
            }
        }

        g.Plants = (await _db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && i.PopulationId == populationId)
            .Select(i => new { i.PlantId, i.Tag }).ToListAsync())
            .Select(i => new PlantRef(i.PlantId, i.Tag))
            .OrderBy(p => p.Tag, StringComparer.Ordinal).ThenBy(p => p.PlantId, StringComparer.Ordinal).ToList();

        var rows = await GroupValues.LoadAsync(_db, projectId, populationId, g.Chosen.Select(t => t.Id).ToList());
        foreach (var row in rows) g.Rows[row.PlantId + "|" + row.TraitId] = row;

        foreach (var plant in g.Plants)
        {
            var parts = new List<string>();
            var allConfirmed = true;
            var missing = false;
            foreach (var trait in g.Chosen)
            {
                if (g.Rows.TryGetValue(plant.PlantId + "|" + trait.Id, out var row) && ValueOf(row) is { } v && IsKnownValue(trait, v))
                {
                    parts.Add(trait.Id + ":" + v);
                    allConfirmed &= row.Confirmed;
                }
                else
                {
                    missing = true;
                    g.MissingByTrait[trait.Id] = g.MissingByTrait.GetValueOrDefault(trait.Id) + 1;
                }
            }

            if (g.Chosen.Count == 0 || missing)
            {
                g.Unsure.Add(plant);
                continue;
            }
            var key = string.Join(',', parts);
            if (!g.ByKey.TryGetValue(key, out var list)) g.ByKey[key] = list = new List<PlantRef>();
            list.Add(plant);
            if (allConfirmed) g.AllConfirmed.Add(plant.PlantId);
        }

        var ordered = g.ByKey.OrderByDescending(e => e.Value.Count).ThenBy(e => e.Key, StringComparer.Ordinal).Select(e => e.Key).ToList();
        if (ordered.Count <= MaxGroups)
        {
            g.TopKeys = ordered;
        }
        else
        {
            g.TopKeys = ordered.Take(MaxGroups - 1).ToList();   // the last slot is the merged "other" group
            g.MergedKeys = ordered.Skip(MaxGroups - 1).ToHashSet(StringComparer.Ordinal);
        }
        return g;
    }

    // A trait that is not in this project (or does not exist) is a 404, told apart from one of the project's own that
    // the groups cannot use (archived, or the AI may not suggest it), a 400.
    private async Task<PedigreeException> TraitProblemAsync(string projectId, int traitId)
    {
        var ownTrait = await _db.TraitDefinitions.AsNoTracking().AnyAsync(t => t.ProjectId == projectId && t.Id == traitId);
        return ownTrait
            ? Bad("traitIds", "Group only by traits the AI can suggest.", PedigreeCodes.AiTraitType)
            : new PedigreeException("traitIds", PedigreeCodes.TraitNotFound, "One of those traits was not found.", 404);
    }

    private static int? ValueOf(GroupValues.Row row) => row.OptionId ?? (row.Bool is { } b ? (b ? 1 : 0) : null);

    // An option that no longer exists leaves the plant without a usable value.
    private static bool IsKnownValue(TraitDefinition trait, int value) =>
        trait.Type == TraitTypes.Boolean ? value is 0 or 1 : trait.Options.Any(o => o.Id == value);

    private static string LabelOf(TraitDefinition trait, int value) =>
        trait.Type == TraitTypes.Boolean ? (value == 1 ? "Yes" : "No") : trait.Options.First(o => o.Id == value).Label;

    private static List<GroupValueDto> ValuesOfKey(Grouping g, PlantRef firstMember) =>
        g.Chosen.Select(t =>
        {
            var v = ValueOf(g.Rows[firstMember.PlantId + "|" + t.Id])!.Value;
            return new GroupValueDto { TraitId = t.Id, Value = v, Label = LabelOf(t, v) };
        }).ToList();

    // ---- the page's other reads ----

    private static List<Guid> Preview(List<PlantRef> members, Dictionary<string, Guid> photos) =>
        members.Where(m => photos.ContainsKey(m.PlantId)).Take(MaxPreview).Select(m => photos[m.PlantId]).ToList();

    private static GroupDecisionCountsDto CountDecisions(List<PlantRef> members, Dictionary<string, string> decisions)
    {
        var counts = new GroupDecisionCountsDto();
        foreach (var m in members)
        {
            switch (decisions.GetValueOrDefault(m.PlantId))
            {
                case SelectionDecisions.Keep: counts.Keep++; break;
                case SelectionDecisions.Maybe: counts.Maybe++; break;
                case SelectionDecisions.Discard: counts.Discard++; break;
                default: counts.Undecided++; break;
            }
        }
        return counts;
    }

    // The newest photo of every plant of the population that has one: one grouped query, this project's photos only.
    private async Task<Dictionary<string, Guid>> NewestPhotosOfPopulationAsync(string projectId, int populationId)
    {
        var rows = await _db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId
                && _db.ProjectItems.Any(i => i.ProjectId == projectId && i.PopulationId == populationId && i.PlantId == p.PlantId))
            .GroupBy(p => p.PlantId)
            .Select(x => new { PlantId = x.Key, Newest = x.OrderByDescending(p => p.CreatedAt).ThenBy(p => p.PhotoId).Select(p => p.PhotoId).First() })
            .ToListAsync();
        return rows.ToDictionary(r => r.PlantId, r => r.Newest, StringComparer.Ordinal);
    }

    private async Task<Dictionary<string, Guid>> NewestPhotosOfPlantsAsync(string projectId, List<string> plantIds)
    {
        var rows = await _db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId && plantIds.Contains(p.PlantId))
            .GroupBy(p => p.PlantId)
            .Select(x => new { PlantId = x.Key, Newest = x.OrderByDescending(p => p.CreatedAt).ThenBy(p => p.PhotoId).Select(p => p.PhotoId).First() })
            .ToListAsync();
        return rows.ToDictionary(r => r.PlantId, r => r.Newest, StringComparer.Ordinal);
    }

    private async Task<Dictionary<string, string>> DecisionsAsync(string projectId, int populationId, List<string>? plantIds)
    {
        var query = _db.SelectionDecisions.AsNoTracking().Where(d => d.ProjectId == projectId && d.PopulationId == populationId);
        if (plantIds is not null) query = query.Where(d => plantIds.Contains(d.PlantId));
        var rows = await query.Select(d => new { d.PlantId, d.Decision }).ToListAsync();
        return rows.ToDictionary(r => r.PlantId, r => r.Decision, StringComparer.Ordinal);
    }

    // The newest score run of the population, when it is still going: how many of its plants wait. Two small queries.
    private async Task<GroupScoringDto?> ScoringAsync(string projectId, int populationId)
    {
        var run = await _db.AiRuns.AsNoTracking()
            .Where(r => r.ProjectId == projectId && r.PopulationId == populationId && r.Kind == AiRunKinds.Score)
            .OrderByDescending(r => r.QueuedAt)
            .Select(r => new { r.Id, r.Status, r.TotalItems, r.DoneItems })
            .FirstOrDefaultAsync();
        if (run is null || !AiRunStatuses.IsActive(run.Status)) return null;

        var waiting = await _db.AiRunItems.AsNoTracking().CountAsync(i => i.ProjectId == projectId && i.RunId == run.Id
            && (i.Status == AiItemStatuses.Pending || i.Status == AiItemStatuses.Running || i.Status == AiItemStatuses.Held));
        return new GroupScoringDto { Status = run.Status, Total = run.TotalItems, Done = run.DoneItems, StillScoring = waiting };
    }
}
