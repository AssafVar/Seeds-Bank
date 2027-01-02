using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Services.Selection;

// The value each plant of one population has for the given traits, for the AI groups view (step 9, S5).
// Per plant and trait: the newest CONFIRMED observation if there is one (a typed value, a measured one, or an AI
// suggestion the breeder accepted); otherwise the newest UNCONFIRMED AI suggestion, flagged Confirmed = false; no
// row at all (or the AI said "can't tell", which writes nothing) is a missing value. A confirmed row always wins, even
// against a newer-dated suggestion, the same way the other readers of "the latest value" treat it (LatestValues).
// "Newest" = latest observed day, then latest entry, then highest id. One query whatever the number of plants; every
// row is tied to the project and joined through this project's items of the population. (RankingValues stays its own
// confirmed-only method: the ranking never counts a suggestion.)
internal static class GroupValues
{
    // OptionId for a scale or category trait, Bool for a boolean one. The AI fields are filled only when asked for
    // (the member list of the owner) and only on an unconfirmed row.
    public sealed record Row(
        string PlantId, int TraitId, int? OptionId, bool? Bool, bool Confirmed, long ObservationId, string? AiConfidence, string? AiReason);

    // Which of the given traits have any value, confirmed or suggested, on a plant of the population. One query.
    public static async Task<HashSet<int>> TraitsWithValuesAsync(
        AppDbContext db, string projectId, int populationId, IReadOnlyCollection<int> traitIds)
    {
        if (traitIds.Count == 0) return new HashSet<int>();
        var ids = await db.PlantObservations.AsNoTracking()
            .Where(o => o.ProjectId == projectId && traitIds.Contains(o.TraitId)
                && db.ProjectItems.Any(i => i.ProjectId == projectId && i.PopulationId == populationId && i.PlantId == o.PlantId))
            .Select(o => o.TraitId).Distinct().ToListAsync();
        return ids.ToHashSet();
    }

    public static async Task<List<Row>> LoadAsync(
        AppDbContext db, string projectId, int populationId, IReadOnlyCollection<int> traitIds,
        IReadOnlyCollection<string>? plantIds = null, bool withAiDetail = false)
    {
        if (traitIds.Count == 0) return new List<Row>();
        if (plantIds is { Count: 0 }) return new List<Row>();

        var observations = db.PlantObservations.AsNoTracking()
            .Where(o => o.ProjectId == projectId && traitIds.Contains(o.TraitId));
        if (plantIds is not null) observations = observations.Where(o => plantIds.Contains(o.PlantId));

        var newest = observations.Where(o =>
            (o.Confirmed
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId && n.Confirmed
                    && (n.ObservedOn > o.ObservedOn
                        || (n.ObservedOn == o.ObservedOn && (n.CreatedAt > o.CreatedAt
                            || (n.CreatedAt == o.CreatedAt && n.Id > o.Id))))))
            || (!o.Confirmed
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId && n.Confirmed)
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.PlantId == o.PlantId && n.TraitId == o.TraitId && !n.Confirmed
                    && (n.ObservedOn > o.ObservedOn
                        || (n.ObservedOn == o.ObservedOn && (n.CreatedAt > o.CreatedAt
                            || (n.CreatedAt == o.CreatedAt && n.Id > o.Id)))))));

        var inPopulation = db.ProjectItems.AsNoTracking().Where(i => i.ProjectId == projectId && i.PopulationId == populationId);
        var joined = from o in newest
                     join i in inPopulation on new { o.ProjectId, o.PlantId } equals new { i.ProjectId, i.PlantId }
                     select o;

        return withAiDetail
            ? await joined.Select(o => new Row(o.PlantId, o.TraitId, o.OptionId, o.BoolValue, o.Confirmed, o.Id,
                o.Confirmed ? null : o.AiConfidence, o.Confirmed ? null : o.AiReason)).ToListAsync()
            : await joined.Select(o => new Row(o.PlantId, o.TraitId, o.OptionId, o.BoolValue, o.Confirmed, o.Id, null, null)).ToListAsync();
    }
}
