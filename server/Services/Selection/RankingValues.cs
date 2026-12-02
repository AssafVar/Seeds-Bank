using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Services.Selection;

// The newest CONFIRMED observation of the given traits for the plants of one
// population, for the selection ranking. Unconfirmed rows (an AI suggestion
// the breeder has not accepted) are ignored both as a candidate and as the
// "newer row" that would hide an older confirmed one. The caller passes only
// non-archived, non-text trait ids. One query, whatever the number of plants.
// (Its own method: LatestValues.LoadAsync / LoadForStabilityAsync do not
// filter on Confirmed.)
internal static class RankingValues
{
    public sealed record Row(string PlantId, int TraitId, decimal? Number, bool? Bool, int? OptionId);

    public static async Task<List<Row>> LoadAsync(
        AppDbContext db, string projectId, int populationId, IReadOnlyCollection<int> traitIds)
    {
        if (traitIds.Count == 0) return new List<Row>();

        return await (
            from o in db.PlantObservations.AsNoTracking()
            where o.ProjectId == projectId && o.Confirmed && traitIds.Contains(o.TraitId)
                && !db.PlantObservations.Any(n => n.ProjectId == o.ProjectId && n.Confirmed && n.PlantId == o.PlantId && n.TraitId == o.TraitId
                    && (n.ObservedOn > o.ObservedOn
                        || (n.ObservedOn == o.ObservedOn && (n.CreatedAt > o.CreatedAt
                            || (n.CreatedAt == o.CreatedAt && n.Id > o.Id)))))
            join i in db.ProjectItems.AsNoTracking().Where(i => i.ProjectId == projectId && i.PopulationId == populationId)
                on new { o.ProjectId, o.PlantId } equals new { i.ProjectId, i.PlantId }
            select new Row(o.PlantId, o.TraitId, o.NumericValue, o.BoolValue, o.OptionId)).ToListAsync();
    }
}
