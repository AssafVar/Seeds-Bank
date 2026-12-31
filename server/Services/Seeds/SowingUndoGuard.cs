using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services.Seeds;

// What stops a sowing from being undone: a seedling that already carries data.
// Undo may only delete seedlings nothing else depends on.
internal static class SowingUndoGuard
{
    // EVERY foreign key that references project_items, as (table, column). A
    // test lists them from pg_constraint and fails when one is missing here, so
    // a new table that points at plants cannot be forgotten by undo.
    public static readonly (string Table, string Column)[] CoveredReferrers =
    {
        ("plant_observations", "plant_id"),
        ("selection_decisions", "plant_id"),
        ("plant_photos", "plant_id"),
        ("ai_run_items", "plant_id"),
        ("project_items", "plant_mother_id"),
        ("project_items", "plant_father_id"),
        ("pollinations", "mother_plant_id"),
        ("pollinations", "father_plant_id"),
    };

    // The reason undo is blocked, or null. Run it AFTER the seedlings are
    // locked (FOR UPDATE), so nothing can be added to them while it counts.
    public static async Task<string?> ReasonAsync(
        AppDbContext db, string projectId, IReadOnlyCollection<string> plantIds, int editedCount)
    {
        if (plantIds.Count == 0) return null;
        var ids = plantIds.ToList();

        var observed = await db.PlantObservations.AsNoTracking()
            .Where(o => o.ProjectId == projectId && ids.Contains(o.PlantId))
            .Select(o => o.PlantId).Distinct().CountAsync();
        var decided = await db.SelectionDecisions.AsNoTracking()
            .Where(d => d.ProjectId == projectId && ids.Contains(d.PlantId))
            .Select(d => d.PlantId).Distinct().CountAsync();

        var photographed = await db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId && ids.Contains(p.PlantId))
            .Select(p => p.PlantId).Distinct().CountAsync();

        // A plant the AI has been asked about (queued, running or finished) keeps its history.
        var aiQueued = await db.AiRunItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && ids.Contains(i.PlantId))
            .Select(i => i.PlantId).Distinct().CountAsync();

        var idSet = ids.ToHashSet(StringComparer.Ordinal);
        var children = await db.ProjectItems.AsNoTracking()
            .Where(i => i.ProjectId == projectId && (ids.Contains(i.MotherPlantId!) || ids.Contains(i.FatherPlantId!)))
            .Select(i => new { i.MotherPlantId, i.FatherPlantId }).ToListAsync();
        var parents = children
            .SelectMany(c => new[] { c.MotherPlantId, c.FatherPlantId })
            .Where(p => p is not null && idSet.Contains(p)).Distinct().Count();

        var pollinated = (await db.Pollinations.AsNoTracking()
                .Where(p => p.ProjectId == projectId && (ids.Contains(p.MotherPlantId!) || ids.Contains(p.FatherPlantId!)))
                .Select(p => new { p.MotherPlantId, p.FatherPlantId }).ToListAsync())
            .SelectMany(p => new[] { p.MotherPlantId, p.FatherPlantId })
            .Where(p => p is not null && idSet.Contains(p)).Distinct().Count();

        var reasons = new List<string>();
        if (observed > 0) reasons.Add(Sentence(observed, "already have observations", "already has observations"));
        if (photographed > 0) reasons.Add(Sentence(photographed, "already have photos", "already has photos"));
        if (aiQueued > 0) reasons.Add(Sentence(aiQueued, "were already given to the AI", "was already given to the AI"));
        if (decided > 0) reasons.Add(Sentence(decided, "already have a selection decision", "already has a selection decision"));
        if (parents > 0) reasons.Add(Sentence(parents, "already have children", "already has children"));
        if (pollinated > 0) reasons.Add(Sentence(pollinated, "are already used in a pollination", "is already used in a pollination"));
        if (editedCount > 0) reasons.Add(Sentence(editedCount, "were edited", "was edited"));
        return reasons.Count == 0 ? null : string.Join(" ", reasons);
    }

    // "3 seedlings already have observations." / "1 seedling already has observations."
    private static string Sentence(int n, string many, string one) =>
        n == 1 ? $"1 seedling {one}." : $"{n} seedlings {many}.";
}
