using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Services.Photos;

// How many photos each plant of a page has, and which one is the cover (the first photo added, oldest
// created_at, photo id as the tie-break). One grouped query for the whole page, always filtered by the
// project id, so a list never costs a query per plant.
internal static class PhotoSummaries
{
    public sealed record Summary(int Count, Guid? CoverPhotoId);

    public static async Task<Dictionary<string, Summary>> LoadAsync(
        AppDbContext db, string projectId, IReadOnlyCollection<string> plantIds)
    {
        var result = new Dictionary<string, Summary>(StringComparer.Ordinal);
        if (plantIds.Count == 0) return result;

        var rows = await db.PlantPhotos.AsNoTracking()
            .Where(p => p.ProjectId == projectId && plantIds.Contains(p.PlantId))
            .GroupBy(p => p.PlantId)
            .Select(g => new
            {
                PlantId = g.Key,
                Count = g.Count(),
                Cover = g.OrderBy(x => x.CreatedAt).ThenBy(x => x.PhotoId).Select(x => x.PhotoId).First(),
            })
            .ToListAsync();
        foreach (var row in rows) result[row.PlantId] = new Summary(row.Count, row.Cover);
        return result;
    }

    public static Summary None { get; } = new(0, null);
}
