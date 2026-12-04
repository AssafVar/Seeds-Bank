using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services.Seeds;

// Input rules for the seed records. Pure.
internal static class SeedRules
{
    public static DateOnly UtcToday() => DateOnly.FromDateTime(DateTime.UtcNow);

    // Plain text: trimmed, empty is none, bounded, no control, zero-width or bidi characters.
    public static string? Text(string? value, int maxLength, string field, string what)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (trimmed.Length > maxLength || InputRules.HasInvisibleOrControl(trimmed))
        {
            throw new PedigreeException(field, PedigreeCodes.InvalidInput,
                $"{what} is plain text of up to {maxLength} characters.");
        }
        return trimmed;
    }

    public static int? Count(int? count, string field)
    {
        if (count is null) return null;
        if (count < 0 || count > SeedLimits.MaxSeedCount)
        {
            throw new PedigreeException(field, PedigreeCodes.InvalidInput,
                "A seed count is a whole number from 0 to 100,000.");
        }
        return count;
    }

    // A calendar date from 1900 to tomorrow (UTC today + 1: a breeder east of UTC is already tomorrow).
    public static DateOnly Date(DateOnly? date, string field) =>
        TraitValueRules.ValidateDate(date, field, UtcToday());

    public static DateOnly? OptionalDate(DateOnly? date, string field) =>
        date is null ? null : Date(date, field);

    public static PedigreeException Quota(string message) =>
        new(null, PedigreeCodes.QuotaExceeded, message);

    public static string Seeds(int n) => n == 1 ? "1 seed" : $"{n} seeds";

    public static string StatusOf(SeedLot? lot) =>
        lot is null || (lot.HarvestedOn is null && lot.SeedCount is null) ? SeedLotStatuses.NotHarvested
        : lot.SeedCount is null ? SeedLotStatuses.CountLater
        : lot.SownCount < lot.SeedCount ? SeedLotStatuses.HasSeed
        : SeedLotStatuses.Empty;
}

// A pollination with one of its lots (or none) and the tags of its parents.
internal sealed class SeedRow
{
    public Pollination Po { get; init; } = null!;
    public SeedLot? Lot { get; init; }
    public string? MotherTag { get; init; }
    public string? FatherTag { get; init; }
}

// GLOBAL LOCK ORDER for every write that takes more than one lock (sowing in
// PR 2 follows it too): the project row (UPDATE projects, LockProjectAsync),
// then the pollination row / the lot rows (in id order), then the line
// counters (in line-id order), then the plants. Never take them the other way round.
internal static class SeedQueries
{
    // Every pollination of the project, once per lot, or once with no lot. All
    // inner sides carry the project id, so a foreign row can never join in.
    public static IQueryable<SeedRow> Rows(AppDbContext db, string projectId) =>
        from po in db.Pollinations.AsNoTracking()
        where po.ProjectId == projectId
        join l0 in db.SeedLots.AsNoTracking().Where(x => x.ProjectId == projectId) on po.Id equals l0.PollinationId into lg
        from l in lg.DefaultIfEmpty()
        join m0 in db.ProjectItems.AsNoTracking().Where(x => x.ProjectId == projectId) on po.MotherPlantId equals m0.PlantId into mg
        from m in mg.DefaultIfEmpty()
        join f0 in db.ProjectItems.AsNoTracking().Where(x => x.ProjectId == projectId) on po.FatherPlantId equals f0.PlantId into fg
        from f in fg.DefaultIfEmpty()
        select new SeedRow { Po = po, Lot = l, MotherTag = m.Tag, FatherTag = f.Tag };

    // The project's lock: every write that checks a cap or a duplicate takes
    // it first, so those checks cannot race. Inside the caller's transaction.
    public static async Task LockProjectAsync(AppDbContext db, string projectId, DateTime now)
    {
        if (db.Database.IsRelational())
        {
            await db.Projects.Where(p => p.ProjectId == projectId)
                .ExecuteUpdateAsync(u => u.SetProperty(p => p.LastUpdate, now));
        }
        else
        {
            await ServiceWrites.TouchProjectAsync(db, projectId, now);
        }
    }

    // SELECT ... FOR UPDATE on one pollination (project-scoped). Plain read in tests.
    public static async Task<Pollination?> LockPollinationAsync(AppDbContext db, string projectId, long id)
    {
        if (db.Database.IsRelational())
        {
            return (await db.Pollinations
                .FromSqlInterpolated($"SELECT * FROM pollinations WHERE project_id = {projectId} AND id = {id} FOR UPDATE")
                .AsNoTracking().ToListAsync()).SingleOrDefault();
        }
        return await db.Pollinations.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == projectId && p.Id == id);
    }

    public static async Task<List<Pollination>> LockBatchAsync(AppDbContext db, string projectId, Guid batchId)
    {
        if (db.Database.IsRelational())
        {
            return await db.Pollinations
                .FromSqlInterpolated($"SELECT * FROM pollinations WHERE project_id = {projectId} AND batch_id = {batchId} ORDER BY id FOR UPDATE")
                .AsNoTracking().ToListAsync();
        }
        return await db.Pollinations.AsNoTracking().Where(p => p.ProjectId == projectId && p.BatchId == batchId).OrderBy(p => p.Id).ToListAsync();
    }

    public static ParentRefDto? ParentRef(string? plantId, string? liveTag, string? removedTag) =>
        plantId is not null ? new ParentRefDto { PlantId = plantId, Tag = liveTag ?? "(unknown)", Removed = false }
        : removedTag is not null ? new ParentRefDto { PlantId = null, Tag = removedTag, Removed = true }
        : null;
}

// Builds the response shapes from rows with a constant number of queries.
internal static class SeedAssembler
{
    private sealed record ParentPlace(string PlantId, string Tag, int LineId, int Generation, string Label);

    // Lots (and not-harvested pollinations) as Inventory rows. At most two
    // extra queries (the parents' placement and the project's lines), none per row.
    public static async Task<List<SeedLotDto>> LotsAsync(AppDbContext db, string projectId, IReadOnlyList<SeedRow> rows)
    {
        var parentIds = rows
            .SelectMany(r => new[] { r.Po.MotherPlantId, r.Po.FatherPlantId })
            .Where(id => id is not null).Select(id => id!).Distinct().ToList();

        var parents = new Dictionary<string, ParentPlace>(StringComparer.Ordinal);
        Dictionary<int, LineInfo>? lines = null;
        if (parentIds.Count > 0)
        {
            parents = (await db.ProjectItems.AsNoTracking()
                    .Where(i => i.ProjectId == projectId && parentIds.Contains(i.PlantId))
                    .Select(i => new { i.PlantId, i.Tag, i.Population.LineId, i.Population.Kind, i.Population.Generation })
                    .ToListAsync())
                .ToDictionary(i => i.PlantId,
                    i => new ParentPlace(i.PlantId, i.Tag, i.LineId, i.Generation ?? 0, TagFormatter.Label(i.Kind ?? 'P', i.Generation ?? 0)),
                    StringComparer.Ordinal);
            lines = (await db.Lines.AsNoTracking().Where(l => l.ProjectId == projectId)
                    .Select(l => new { l.Id, l.Name, l.IsFounders, l.SuccessorLineId }).ToListAsync())
                .ToDictionary(l => l.Id, l => new LineInfo(l.Id, l.Name, l.IsFounders, l.SuccessorLineId, null, true, true));
        }

        var becomes = new Dictionary<(string?, string?), SeedPlacementDto?>();
        var result = new List<SeedLotDto>(rows.Count);
        foreach (var r in rows)
        {
            var key = (r.Po.MotherPlantId, r.Po.FatherPlantId);
            if (!becomes.TryGetValue(key, out var placement))
            {
                placement = lines is null ? null : PlacementFor(r.Po, parents, lines);
                becomes[key] = placement;
            }
            result.Add(ToDto(r, placement));
        }
        return result;
    }

    public static async Task<SeedLotDto?> OneLotAsync(AppDbContext db, string projectId, long lotId)
    {
        var row = await SeedQueries.Rows(db, projectId).Where(r => r.Lot!.Id == lotId).FirstOrDefaultAsync();
        return row is null ? null : (await LotsAsync(db, projectId, new[] { row }))[0];
    }

    // What the seedlings would be: the planner's own answer for these parents,
    // with no line chosen. Null when a parent was removed.
    // PROVISIONAL until T-4 (PlacementPlanner): the line info is built from one
    // query of the project's lines (id, name, founders, successor) so a page stays
    // at 4 commands. ForkedFromLineId, HasPlants/HasOrigin and the sibling lines are
    // not loaded; they only change the answer for a cross between different lines
    // (PR 5) or an explicit line choice. SeedPlacementTests pins the parity with
    // PlantService.PreviewAsync for a founder self, an F1 self and a successor line.
    private static SeedPlacementDto? PlacementFor(Pollination po, Dictionary<string, ParentPlace> parents, Dictionary<int, LineInfo> lines)
    {
        if (po.MotherPlantId is null || po.FatherPlantId is null) return null;
        if (!parents.TryGetValue(po.MotherPlantId, out var mother) || !parents.TryGetValue(po.FatherPlantId, out var father)) return null;
        try
        {
            var placement = PedigreeRules.Place(new PlacementRequest(
                mother.PlantId, father.PlantId,
                new ParentInfo(mother.PlantId, mother.Tag, mother.LineId, mother.Generation, mother.Label),
                new ParentInfo(father.PlantId, father.Tag, father.LineId, father.Generation, father.Label),
                null, false, null), lines);
            var name = placement.LineId is { } id && lines.TryGetValue(id, out var line) ? line.Name : placement.NewLineName ?? string.Empty;
            return new SeedPlacementDto
            {
                LineName = name,
                StartsNewLine = placement.StartsNewLine,
                Kind = placement.Kind.ToString(),
                Generation = placement.Generation,
                Label = TagFormatter.Label(placement.Kind, placement.Generation),
            };
        }
        catch (PedigreeException)
        {
            return null;
        }
    }

    private static SeedLotDto ToDto(SeedRow r, SeedPlacementDto? becomes)
    {
        var lot = r.Lot;
        var po = r.Po;
        return new SeedLotDto
        {
            PollinationId = po.Id,
            LotId = lot?.Id,
            ProjectId = po.ProjectId,
            Mother = SeedQueries.ParentRef(po.MotherPlantId, r.MotherTag, po.MotherRemovedTag),
            Father = SeedQueries.ParentRef(po.FatherPlantId, r.FatherTag, po.FatherRemovedTag),
            IsSelf = po.IsSelf,
            PollinatedOn = po.PollinatedOn,
            HarvestedOn = lot?.HarvestedOn,
            SeedCount = lot?.SeedCount,
            SownCount = lot?.SownCount ?? 0,
            Remaining = lot?.SeedCount is { } count ? count - lot.SownCount : null,
            Status = SeedRules.StatusOf(lot),
            Storage = lot?.StorageLocation,
            Note = lot?.Note,
            PollinationNote = po.Note,
            CanDelete = lot is not null && lot.SownCount == 0,
            Version = lot?.RowVersion,
            PollinationVersion = po.RowVersion,
            Becomes = becomes,
            CreatedAt = lot?.CreatedAt ?? po.CreatedAt,
        };
    }

    // Pollinations with their parents' tags and lot totals: two extra queries.
    public static async Task<List<PollinationDto>> PollinationsAsync(AppDbContext db, string projectId, IReadOnlyList<Pollination> pollinations)
    {
        if (pollinations.Count == 0) return new List<PollinationDto>();

        var plantIds = pollinations
            .SelectMany(p => new[] { p.MotherPlantId, p.FatherPlantId })
            .Where(id => id is not null).Select(id => id!).Distinct().ToList();
        var tags = plantIds.Count == 0
            ? new Dictionary<string, string>()
            : await db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && plantIds.Contains(i.PlantId))
                .Select(i => new { i.PlantId, i.Tag })
                .ToDictionaryAsync(i => i.PlantId, i => i.Tag, StringComparer.Ordinal);

        var ids = pollinations.Select(p => p.Id).ToList();
        var lots = (await db.SeedLots.AsNoTracking()
                .Where(l => l.ProjectId == projectId && ids.Contains(l.PollinationId))
                .Select(l => new { l.PollinationId, l.SeedCount, l.SownCount })
                .ToListAsync())
            .GroupBy(l => l.PollinationId)
            .ToDictionary(g => g.Key, g => (
                Count: g.Count(), Uncounted: g.Count(x => x.SeedCount is null),
                Seed: g.Sum(x => x.SeedCount ?? 0), Sown: g.Sum(x => x.SownCount)));

        return pollinations.Select(p =>
        {
            var t = lots.GetValueOrDefault(p.Id);
            return new PollinationDto
            {
                Id = p.Id,
                ProjectId = p.ProjectId,
                Mother = SeedQueries.ParentRef(p.MotherPlantId, p.MotherPlantId is null ? null : tags.GetValueOrDefault(p.MotherPlantId), p.MotherRemovedTag),
                Father = SeedQueries.ParentRef(p.FatherPlantId, p.FatherPlantId is null ? null : tags.GetValueOrDefault(p.FatherPlantId), p.FatherRemovedTag),
                IsSelf = p.IsSelf,
                PollinatedOn = p.PollinatedOn,
                Note = p.Note,
                BatchId = p.BatchId,
                Status = t.Count > 0 ? "harvested" : "awaitingHarvest",
                LotCount = t.Count,
                UncountedLotCount = t.Uncounted,
                SeedCount = t.Seed,
                SownCount = t.Sown,
                Version = p.RowVersion,
                CreatedAt = p.CreatedAt,
            };
        }).ToList();
    }
}
