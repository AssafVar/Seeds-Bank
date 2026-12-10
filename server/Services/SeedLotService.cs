using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Seeds;

namespace SeedsBank.Server.Services;

public class SeedLotService : ISeedLotService
{
    private const int WriteAttempts = 3;

    private readonly AppDbContext _db;

    private readonly PedigreeOptions _options;

    public SeedLotService(AppDbContext db, IOptions<PedigreeOptions> options)
    {
        _db = db;
        _options = options.Value;
    }

    // ---- the Inventory ----

    public async Task<PagedResultDto<SeedLotDto>> GetInventoryAsync(string projectId, SeedLotQuery query)
    {
        var status = query.Status?.Trim() ?? "all";
        var sort = query.Sort?.Trim() ?? "harvest";
        if (!SeedLotStatuses.Filters.Contains(status))
            throw Invalid("status", "The status is all, hasSeed, empty, countLater, notHarvested or toCount.");
        if (sort is not ("harvest" or "remaining" or "parent" or "created"))
            throw Invalid("sort", "Sort by harvest, remaining, parent or created.");
        var search = InputRules.ValidateSearch(query.Q);
        if (query.PlantId is { Length: > 255 }) throw Invalid("plantId", "A plant id is at most 255 characters.");
        var (page, pageSize, skip) = InputRules.ClampPaging(query.Page, query.PageSize);

        var rows = SeedQueries.Rows(_db, projectId);
        if (query.PollinationId is { } pollinationId) rows = rows.Where(r => r.Po.Id == pollinationId);
        if (!string.IsNullOrWhiteSpace(query.PlantId))
        {
            var plantId = query.PlantId.Trim();
            rows = rows.Where(r => r.Po.MotherPlantId == plantId || r.Po.FatherPlantId == plantId);
        }
        rows = status switch
        {
            SeedLotStatuses.NotHarvested => rows.Where(r => r.Lot == null || (r.Lot.HarvestedOn == null && r.Lot.SeedCount == null)),
            SeedLotStatuses.CountLater => rows.Where(r => r.Lot != null && r.Lot.SeedCount == null && r.Lot.HarvestedOn != null),
            SeedLotStatuses.ToCount => rows.Where(r => r.Lot == null || (r.Lot.HarvestedOn == null && r.Lot.SeedCount == null)
                || (r.Lot.SeedCount == null && r.Lot.HarvestedOn != null)),
            SeedLotStatuses.HasSeed => rows.Where(r => r.Lot != null && r.Lot.SeedCount != null && r.Lot.SownCount < r.Lot.SeedCount),
            SeedLotStatuses.Empty => rows.Where(r => r.Lot != null && r.Lot.SeedCount != null && r.Lot.SownCount >= r.Lot.SeedCount),
            _ => rows,
        };
        if (search is not null)
        {
            var pattern = InputRules.LikeContains(search);
            var lower = InputRules.LikeContains(search.ToLowerInvariant());
            var esc = InputRules.LikeEscape;
            rows = rows.Where(r =>
                EF.Functions.Like(r.MotherTag!, pattern, esc)
                || EF.Functions.Like(r.FatherTag!, pattern, esc)
                || (r.Po.MotherRemovedTag != null && EF.Functions.Like(r.Po.MotherRemovedTag.ToLower(), lower, esc))
                || (r.Po.FatherRemovedTag != null && EF.Functions.Like(r.Po.FatherRemovedTag.ToLower(), lower, esc))
                || (r.Lot != null && r.Lot.StorageLocation != null && EF.Functions.Like(r.Lot.StorageLocation.ToLower(), lower, esc)));
        }

        var total = await rows.CountAsync();

        // Every order ends in the ids, so paging is stable. Rows with no value sort last.
        IOrderedQueryable<SeedRow> ordered = sort switch
        {
            "remaining" => rows.OrderBy(r => r.Lot == null || r.Lot.SeedCount == null)
                .ThenByDescending(r => r.Lot == null ? 0 : (r.Lot.SeedCount ?? 0) - r.Lot.SownCount),
            "parent" => rows.OrderBy(r => r.MotherTag ?? r.Po.MotherRemovedTag),
            "created" => rows.OrderByDescending(r => r.Lot == null ? r.Po.CreatedAt : r.Lot.CreatedAt),
            _ => rows.OrderBy(r => r.Lot == null || r.Lot.HarvestedOn == null)
                .ThenByDescending(r => r.Lot == null ? null : r.Lot.HarvestedOn),
        };
        var pageRows = await ordered
            .ThenByDescending(r => r.Lot == null ? 0 : r.Lot.Id)
            .ThenByDescending(r => r.Po.Id)
            .Skip((int)skip).Take(pageSize).ToListAsync();

        return new PagedResultDto<SeedLotDto>
        {
            Items = await SeedAssembler.LotsAsync(_db, projectId, pageRows),
            TotalCount = total, Page = page, PageSize = pageSize,
        };
    }

    public Task<SeedLotDto?> GetAsync(string projectId, long lotId) =>
        SeedAssembler.OneLotAsync(_db, projectId, lotId);

    // ---- the lot's sowings ----

    public async Task<PagedResultDto<LotSowingDto>?> GetSowingsAsync(string projectId, long lotId, SowingHistoryQuery query)
    {
        var (page, pageSize, skip) = InputRules.ClampPaging(query.Page, query.PageSize);
        if (!await _db.SeedLots.AnyAsync(l => l.ProjectId == projectId && l.Id == lotId)) return null;

        var rows = from i in _db.SowingItems.AsNoTracking()
                   where i.ProjectId == projectId && i.LotId == lotId
                   join s in _db.Sowings.AsNoTracking().Where(x => x.ProjectId == projectId) on i.SowingId equals s.Id
                   select new { s.Id, s.SownOn, s.Total, i.Quantity, s.CreatedAt };
        var total = await rows.CountAsync();
        var pageRows = await rows.OrderByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id)
            .Skip((int)skip).Take(pageSize).ToListAsync();

        var ids = pageRows.Select(r => r.Id).ToList();
        var populations = ids.Count == 0
            ? new Dictionary<long, List<LotSowingGroupDto>>()
            : (await (from sp in _db.SowingPopulations.AsNoTracking()
                      where sp.ProjectId == projectId && ids.Contains(sp.SowingId)
                      join p in _db.Populations.AsNoTracking().Where(x => x.ProjectId == projectId) on sp.PopulationId equals p.Id
                      join ln in _db.Lines.AsNoTracking().Where(x => x.ProjectId == projectId) on p.LineId equals ln.Id
                      join f0 in _db.Fields.AsNoTracking().Where(x => x.ProjectId == projectId) on p.FieldId equals f0.Id into fg
                      from f in fg.DefaultIfEmpty()
                      orderby sp.Id
                      select new { sp.SowingId, p.Season, p.Year, p.Kind, p.Generation, LineName = ln.Name, FieldName = f.Name }).ToListAsync())
                .GroupBy(x => x.SowingId)
                .ToDictionary(g => g.Key, g => g
                    .Select(x => new LotSowingGroupDto
                    {
                        LineName = x.LineName,
                        Label = x.Kind is { } kind && x.Generation is { } generation ? TagFormatter.Label(kind, generation) : string.Empty,
                        PopulationName = PopulationNames.Name(x.Season, x.Year, x.FieldName),
                    })
                    .DistinctBy(x => x.PopulationName).ToList());

        return new PagedResultDto<LotSowingDto>
        {
            Items = pageRows.Select(r => new LotSowingDto
            {
                SowingId = r.Id, SownOn = r.SownOn, Quantity = r.Quantity, Total = r.Total, CreatedAt = r.CreatedAt,
                Populations = (populations.GetValueOrDefault(r.Id) ?? new List<LotSowingGroupDto>()).Select(g => g.PopulationName).ToList(),
                Groups = populations.GetValueOrDefault(r.Id) ?? new List<LotSowingGroupDto>(),
            }).ToList(),
            TotalCount = total, Page = page, PageSize = pageSize,
        };
    }

    // ---- edit one lot ----

    public async Task<SeedLotDto?> UpdateAsync(string projectId, long lotId, SeedLotUpdateRequest request)
    {
        if (request.Version is null) throw Invalid("version", "Send the version you saw.");
        var harvested = SeedRules.OptionalDate(request.HarvestedOn, "harvestedOn");
        var count = SeedRules.Count(request.SeedCount, "seedCount");
        var storage = SeedRules.Text(request.Storage, SeedLimits.MaxStorageLength, "storage", "Storage");
        var note = SeedRules.Text(request.Note, Pollination.MaxNoteLength, "note", "A note");
        var version = request.Version.Value;

        var found = await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            // Lock order: the project first (this also moves its last update), then the lot.
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
            if (harvested is { } day)
            {
                var pollinated = await PollinationDateAsync(projectId, lotId);
                if (pollinated is null) return false;
                if (day < pollinated) throw Invalid("harvestedOn", "The harvest cannot be before the pollination.");
            }
            if (!await ApplyAsync(projectId, lotId, version, count, harvested, storage, note, applyText: true, "")) return false;
            if (transaction is not null) await transaction.CommitAsync();
            return true;
        });
        return found ? await SeedAssembler.OneLotAsync(_db, projectId, lotId) : null;
    }

    private async Task<DateOnly?> PollinationDateAsync(string projectId, long lotId) =>
        await (from l in _db.SeedLots.AsNoTracking()
               where l.ProjectId == projectId && l.Id == lotId
               join p in _db.Pollinations.AsNoTracking().Where(x => x.ProjectId == projectId) on l.PollinationId equals p.Id
               select (DateOnly?)p.PollinatedOn).FirstOrDefaultAsync();

    // One conditional UPDATE: the row is found by project and id, must have the
    // caller's version, and the new count must not be under what was sown (no
    // count is only allowed while nothing was sown). Zero rows: the row is
    // read again to say which rule it broke. Returns false when the lot does not exist.
    private async Task<bool> ApplyAsync(
        string projectId, long lotId, int version, int? count, DateOnly? harvested,
        string? storage, string? note, bool applyText, string itemPrefix)
    {
        int affected;
        if (_db.Database.IsRelational())
        {
            var query = _db.SeedLots.Where(l => l.ProjectId == projectId && l.Id == lotId && l.RowVersion == version
                && ((count == null && l.SownCount == 0) || (count != null && l.SownCount <= count)));
            affected = applyText
                ? await query.ExecuteUpdateAsync(u => u
                    .SetProperty(l => l.HarvestedOn, harvested)
                    .SetProperty(l => l.SeedCount, count)
                    .SetProperty(l => l.StorageLocation, storage)
                    .SetProperty(l => l.Note, note)
                    .SetProperty(l => l.RowVersion, l => l.RowVersion + 1))
                : await query.ExecuteUpdateAsync(u => u
                    .SetProperty(l => l.HarvestedOn, l => harvested ?? l.HarvestedOn)
                    .SetProperty(l => l.SeedCount, count)
                    .SetProperty(l => l.RowVersion, l => l.RowVersion + 1));
        }
        else
        {
            var lot = await _db.SeedLots.FirstOrDefaultAsync(l => l.ProjectId == projectId && l.Id == lotId);
            if (lot is not null && lot.RowVersion == version && ((count == null && lot.SownCount == 0) || (count != null && lot.SownCount <= count)))
            {
                _db.Entry(lot).Property(l => l.RowVersion).OriginalValue = version;
                lot.RowVersion = version + 1;
                lot.SeedCount = count;
                if (applyText)
                {
                    lot.HarvestedOn = harvested; lot.StorageLocation = storage; lot.Note = note;
                }
                else if (harvested is not null)
                {
                    lot.HarvestedOn = harvested;
                }
                await _db.SaveChangesAsync();
                affected = 1;
            }
            else
            {
                affected = 0;
            }
        }
        if (affected == 1) return true;

        var current = await _db.SeedLots.AsNoTracking()
            .Where(l => l.ProjectId == projectId && l.Id == lotId)
            .Select(l => new { l.RowVersion, l.SownCount }).FirstOrDefaultAsync();
        if (current is null) return false;
        if (current.RowVersion != version)
        {
            throw PedigreeException.Conflict(itemPrefix + "version", PedigreeCodes.VersionConflict,
                "This seed lot was changed elsewhere. Reload to see the latest.");
        }
        if (count is null)
        {
            throw PedigreeException.Conflict(itemPrefix + "seedCount", PedigreeCodes.BelowSown,
                $"{SeedRules.Seeds(current.SownCount)} from this lot were already sown, so the count cannot be removed.");
        }
        throw PedigreeException.Conflict(itemPrefix + "seedCount", PedigreeCodes.BelowSown,
            $"{SeedRules.Seeds(current.SownCount)} {(current.SownCount == 1 ? "was" : "were")} already sown.");
    }

    // ---- bulk counts (the Harvest day page) ----

    // Each item is a lot to count (lotId) or a pollination with no lot yet whose
    // first lot is created with the count (pollinationId). All or nothing.
    public async Task<BulkCountsResultDto> SetCountsAsync(string projectId, BulkCountsRequest request)
    {
        var items = request.Items;
        if (items is null || items.Count < 1 || items.Count > SeedLimits.MaxBulkCounts)
            throw Invalid("items", "Send 1 to 200 items at a time.");
        var seenLots = new HashSet<long>();
        var seenPollinations = new HashSet<long>();
        for (var i = 0; i < items.Count; i++)
        {
            var item = items[i];
            if (item is null || (item.LotId is null) == (item.PollinationId is null))
                throw Invalid($"items[{i}].lotId", "Every item needs a lot or a pollination, not both.");
            if (item.LotId is { } lotId && !seenLots.Add(lotId)) throw Invalid($"items[{i}].lotId", "A lot is listed twice.");
            if (item.PollinationId is { } pollinationId && !seenPollinations.Add(pollinationId))
                throw Invalid($"items[{i}].pollinationId", "A pollination is listed twice.");
            if (item.SeedCount is null) throw Invalid($"items[{i}].seedCount", "Every item needs a seed count.");
            SeedRules.Count(item.SeedCount, $"items[{i}].seedCount");
            if (item.LotId is not null && item.Version is null) throw Invalid($"items[{i}].version", "Send the version you saw.");
            SeedRules.OptionalDate(item.HarvestedOn, $"items[{i}].harvestedOn");
        }

        var lotIds = seenLots.ToList();
        var pollinationIds = seenPollinations.ToList();
        var createdIds = new long[items.Count];
        await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            // Lock order: the project first (this also moves its last update), then the pollinations
            // and the lots (in id order).
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
            var locked = pollinationIds.Count == 0
                ? new Dictionary<long, Pollination>()
                : (await SeedQueries.LockPollinationsAsync(_db, projectId, pollinationIds)).ToDictionary(p => p.Id);
            var hasLots = pollinationIds.Count == 0
                ? new HashSet<long>()
                : (await _db.SeedLots.AsNoTracking()
                    .Where(l => l.ProjectId == projectId && pollinationIds.Contains(l.PollinationId))
                    .Select(l => l.PollinationId).Distinct().ToListAsync()).ToHashSet();

            // Every lot, with the project, in one query; a foreign id is an unknown id.
            var known = lotIds.Count == 0
                ? new Dictionary<long, (int RowVersion, int SownCount, DateOnly PollinatedOn)>()
                : (await (from l in _db.SeedLots.AsNoTracking()
                          where l.ProjectId == projectId && lotIds.Contains(l.Id)
                          join p in _db.Pollinations.AsNoTracking().Where(x => x.ProjectId == projectId) on l.PollinationId equals p.Id
                          select new { l.Id, l.RowVersion, l.SownCount, p.PollinatedOn }).ToListAsync())
                    .ToDictionary(l => l.Id, l => (l.RowVersion, l.SownCount, l.PollinatedOn));

            // The rules, checked for every item before the first write, so the
            // answer names the first item that fails. The conditional UPDATEs
            // below still decide under concurrency.
            var today = SeedRules.UtcToday();
            var harvestOn = new DateOnly[items.Count];
            for (var i = 0; i < items.Count; i++)
            {
                var item = items[i];
                if (item.LotId is { } lotId)
                {
                    if (!known.TryGetValue(lotId, out var lot)) throw PedigreeException.LotNotFound($"items[{i}].lotId");
                    if (item.HarvestedOn is { } day && day < lot.PollinatedOn)
                        throw Invalid($"items[{i}].harvestedOn", "The harvest cannot be before the pollination.");
                    if (lot.RowVersion != item.Version)
                        throw PedigreeException.Conflict($"items[{i}].version", PedigreeCodes.VersionConflict, "This seed lot was changed elsewhere. Reload to see the latest.");
                    if (lot.SownCount > item.SeedCount)
                        throw PedigreeException.Conflict($"items[{i}].seedCount", PedigreeCodes.BelowSown, $"{SeedRules.Seeds(lot.SownCount)} {(lot.SownCount == 1 ? "was" : "were")} already sown.");
                }
                else
                {
                    var pollinationId = item.PollinationId!.Value;
                    if (!locked.TryGetValue(pollinationId, out var po)) throw PedigreeException.PollinationNotFound($"items[{i}].pollinationId");
                    if (hasLots.Contains(pollinationId))
                        throw PedigreeException.Conflict($"items[{i}].pollinationId", PedigreeCodes.AlreadyHarvested, "This pollination already has a seed lot.");
                    if (item.HarvestedOn is { } day && day < po.PollinatedOn)
                        throw Invalid($"items[{i}].harvestedOn", "The harvest cannot be before the pollination.");
                    // Today, unless the pollination is dated later still (a breeder east of UTC).
                    harvestOn[i] = item.HarvestedOn ?? (today < po.PollinatedOn ? po.PollinatedOn : today);
                }
            }
            if (pollinationIds.Count > 0
                && await _db.SeedLots.CountAsync(l => l.ProjectId == projectId) + pollinationIds.Count > _options.MaxLotsPerProject)
                throw SeedRules.Quota($"This project is at its limit of {_options.MaxLotsPerProject} seed lots.");

            // In lot-id order, so two requests with the same lots cannot deadlock.
            foreach (var index in Enumerable.Range(0, items.Count).Where(i => items[i].LotId is not null).OrderBy(i => items[i].LotId))
            {
                var item = items[index];
                if (!await ApplyAsync(projectId, item.LotId!.Value, item.Version!.Value, item.SeedCount, item.HarvestedOn,
                        null, null, applyText: false, $"items[{index}]."))
                {
                    throw PedigreeException.LotNotFound($"items[{index}].lotId");
                }
            }

            var created = new List<(int Index, SeedLot Lot)>();
            for (var i = 0; i < items.Count; i++)
            {
                if (items[i].PollinationId is not { } pollinationId) continue;
                var lot = new SeedLot
                {
                    ProjectId = projectId, PollinationId = pollinationId, HarvestedOn = harvestOn[i], SeedCount = items[i].SeedCount,
                    SownCount = 0, RowVersion = 1, CreatedAt = DateTime.UtcNow,
                };
                _db.SeedLots.Add(lot);
                created.Add((i, lot));
            }
            if (created.Count > 0) await _db.SaveChangesAsync();
            foreach (var (index, lot) in created) createdIds[index] = lot.Id;
            if (transaction is not null) await transaction.CommitAsync();
            return true;
        });

        // The response follows the request order.
        var ids = Enumerable.Range(0, items.Count).Select(i => items[i].LotId ?? createdIds[i]).ToList();
        var rows = await SeedQueries.Rows(_db, projectId).Where(r => r.Lot != null && ids.Contains(r.Lot.Id)).ToListAsync();
        var byLot = rows.ToDictionary(r => r.Lot!.Id);
        return new BulkCountsResultDto { Items = await SeedAssembler.LotsAsync(_db, projectId, ids.Select(id => byLot[id]).ToList()) };
    }

    // ---- delete ----

    public async Task<bool> DeleteAsync(string projectId, long lotId)
    {
        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            // Lock order: the project first (this also moves its last update), then the lot.
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
            int deleted;
            if (_db.Database.IsRelational())
            {
                deleted = await _db.SeedLots.Where(l => l.ProjectId == projectId && l.Id == lotId && l.SownCount == 0).ExecuteDeleteAsync();
            }
            else
            {
                var lot = await _db.SeedLots.FirstOrDefaultAsync(l => l.ProjectId == projectId && l.Id == lotId && l.SownCount == 0);
                if (lot is not null) { _db.SeedLots.Remove(lot); await _db.SaveChangesAsync(); }
                deleted = lot is null ? 0 : 1;
            }
            if (deleted == 1)
            {
                if (transaction is not null) await transaction.CommitAsync();
                return true;
            }

            var sown = await _db.SeedLots.AsNoTracking()
                .Where(l => l.ProjectId == projectId && l.Id == lotId).Select(l => (int?)l.SownCount).FirstOrDefaultAsync();
            if (sown is null) return false;
            throw PedigreeException.Conflict(null, PedigreeCodes.HasSowings,
                $"{SeedRules.Seeds(sown.Value)} from this lot were already sown, so it cannot be deleted.");
        });
    }

    private static PedigreeException Invalid(string field, string message) =>
        new(field, PedigreeCodes.InvalidInput, message);
}
