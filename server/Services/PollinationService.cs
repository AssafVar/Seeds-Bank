using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Seeds;

namespace SeedsBank.Server.Services;

public class PollinationService : IPollinationService
{
    private const int WriteAttempts = 3;

    private readonly AppDbContext _db;
    private readonly PedigreeOptions _options;

    public PollinationService(AppDbContext db, IOptions<PedigreeOptions> options)
    {
        _db = db;
        _options = options.Value;
    }

    // ---- mark selfed ----

    public async Task<SelfBatchResultDto> SelfBatchAsync(string projectId, SelfBatchRequest request)
    {
        // 1. The shape of the request. Nothing is looked up until all of it is valid.
        var ids = request.PlantIds;
        if (ids is null || ids.Count < 1 || ids.Count > SeedLimits.MaxSelfBatch)
            throw Invalid(PedigreeFields.PlantIds, "Send 1 to 1000 plants at a time.");
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var id in ids)
        {
            if (string.IsNullOrWhiteSpace(id) || id.Length > 255) throw Invalid(PedigreeFields.PlantIds, "Every item needs a plant.");
            if (!seen.Add(id)) throw Invalid(PedigreeFields.PlantIds, "A plant is listed twice.");
        }
        if (request.ClientBatchId is null || request.ClientBatchId == Guid.Empty)
            throw Invalid("clientBatchId", "Send an id for this request.");
        if (request.ExpectKeepInPopulationId is null)
            throw Invalid("expectKeepInPopulationId", "Say which population the plants were kept in.");
        var populationId = request.ExpectKeepInPopulationId.Value;
        var batchId = request.ClientBatchId.Value;
        var on = SeedRules.Date(request.PollinatedOn, "pollinatedOn");

        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            var now = DateTime.UtcNow;
            // The project row lock: a second Mark selfed waits here and then sees this one's rows.
            await SeedQueries.LockProjectAsync(_db, projectId, now);

            // 2. Replay: the same request again answers with what it made, before any other check.
            var existing = await _db.Pollinations.AsNoTracking()
                .Where(p => p.ProjectId == projectId && p.BatchId == batchId).OrderBy(p => p.Id).ToListAsync();
            if (existing.Count > 0)
            {
                var liveMothers = existing.Where(p => p.MotherPlantId is not null).Select(p => p.MotherPlantId!).ToList();
                // A retry says the same thing: the same plants and, when it names one, the same date.
                if (existing.Count != ids.Count || liveMothers.Any(m => !seen.Contains(m))
                    || (request.PollinatedOn is not null && existing.Any(p => p.PollinatedOn != on)))
                {
                    throw PedigreeException.Conflict(null, PedigreeCodes.BatchMismatch,
                        "That request id was already used for a different set of plants.");
                }
                return new SelfBatchResultDto
                {
                    BatchId = batchId, Replayed = true,
                    Pollinations = await SeedAssembler.PollinationsAsync(_db, projectId, existing),
                };
            }

            var count = await _db.Pollinations.CountAsync(p => p.ProjectId == projectId);
            if (count + ids.Count > _options.MaxPollinationsPerProject)
                throw SeedRules.Quota($"This project is at its limit of {_options.MaxPollinationsPerProject} pollinations.");

            // 3. Every plant, resolved with the project in one query.
            var plants = await _db.ProjectItems.AsNoTracking()
                .Where(i => i.ProjectId == projectId && ids.Contains(i.PlantId))
                .Select(i => new { i.PlantId, i.Tag, i.PopulationId })
                .ToDictionaryAsync(i => i.PlantId, StringComparer.Ordinal);
            var unknown = ids.FirstOrDefault(id => !plants.ContainsKey(id));
            if (unknown is not null) throw PedigreeException.ParentNotFound(PedigreeFields.PlantIds, unknown);

            // 4. Kept, still, in the population the caller saw.
            var population = await _db.Populations.AsNoTracking().AnyAsync(p => p.ProjectId == projectId && p.Id == populationId);
            if (!population) throw Invalid("expectKeepInPopulationId", "Say which population the plants were kept in.");
            var kept = (await _db.SelectionDecisions.AsNoTracking()
                    .Where(d => d.ProjectId == projectId && d.PopulationId == populationId && d.Decision == SelectionDecisions.Keep && ids.Contains(d.PlantId))
                    .Select(d => d.PlantId).ToListAsync())
                .ToHashSet(StringComparer.Ordinal);
            var notKept = ids.Where(id => plants[id].PopulationId != populationId || !kept.Contains(id)).ToList();
            if (notKept.Count > 0)
            {
                throw new PedigreeException(PedigreeFields.PlantIds, PedigreeCodes.NotKept,
                    notKept.Count == 1 ? "1 plant is no longer kept in this population." : $"{notKept.Count} plants are no longer kept in this population.", 409)
                { PlantIds = notKept };
            }

            // 5. Already selfed: all or nothing, unless the caller asks to record again.
            if (!request.AllowRepeat)
            {
                var selfed = (await _db.Pollinations.AsNoTracking()
                        .Where(p => p.ProjectId == projectId && p.IsSelf && p.MotherPlantId != null && ids.Contains(p.MotherPlantId))
                        .Select(p => p.MotherPlantId!).Distinct().ToListAsync())
                    .ToHashSet(StringComparer.Ordinal);
                var again = ids.Where(selfed.Contains).ToList();
                if (again.Count > 0)
                {
                    throw new PedigreeException(PedigreeFields.PlantIds, PedigreeCodes.AlreadySelfed,
                        again.Count == 1 ? "1 plant was already selfed." : $"{again.Count} plants were already selfed.", 409)
                    { PlantIds = again };
                }
            }

            // 6. Everything in one save.
            var created = ids.Select(id => new Pollination
            {
                ProjectId = projectId, MotherPlantId = id, FatherPlantId = id, IsSelf = true,
                PollinatedOn = on, BatchId = batchId, RowVersion = 1, CreatedAt = now,
            }).ToList();
            _db.Pollinations.AddRange(created);
            await _db.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
            return new SelfBatchResultDto
            {
                BatchId = batchId, Replayed = false,
                Pollinations = await SeedAssembler.PollinationsAsync(_db, projectId, created),
            };
        });
    }

    public async Task<bool> UndoBatchAsync(string projectId, Guid batchId)
    {
        if (batchId == Guid.Empty) return false;
        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
            var rows = await SeedQueries.LockBatchAsync(_db, projectId, batchId);
            if (rows.Count == 0) return false;

            var ids = rows.Select(r => r.Id).ToList();
            if (await _db.SeedLots.AnyAsync(l => l.ProjectId == projectId && ids.Contains(l.PollinationId)))
            {
                throw PedigreeException.Conflict(null, PedigreeCodes.HasLots,
                    "Some of these plants already have seed recorded, so this cannot be undone.");
            }

            await RemovePollinationsAsync(projectId, ids);
            if (transaction is not null) await transaction.CommitAsync();
            return true;
        });
    }

    private async Task RemovePollinationsAsync(string projectId, List<long> ids)
    {
        if (_db.Database.IsRelational())
        {
            await _db.Pollinations.Where(p => p.ProjectId == projectId && ids.Contains(p.Id)).ExecuteDeleteAsync();
        }
        else
        {
            _db.Pollinations.RemoveRange(await _db.Pollinations.Where(p => p.ProjectId == projectId && ids.Contains(p.Id)).ToListAsync());
            await _db.SaveChangesAsync();
        }
    }

    // ---- reads ----

    public async Task<PagedResultDto<PollinationDto>> GetPageAsync(string projectId, PollinationQuery query)
    {
        var status = query.Status?.Trim() ?? "all";
        var sort = query.Sort?.Trim() ?? "date";
        if (status is not ("all" or "awaitingHarvest" or "harvested")) throw Invalid("status", "The status is all, awaitingHarvest or harvested.");
        if (sort is not ("date" or "created" or "parent")) throw Invalid("sort", "Sort by date, created or parent.");
        var search = InputRules.ValidateSearch(query.Q);
        if (query.PlantId is { Length: > 255 }) throw Invalid("plantId", "A plant id is at most 255 characters.");
        var (page, pageSize, skip) = InputRules.ClampPaging(query.Page, query.PageSize);

        var rows = from po in _db.Pollinations.AsNoTracking()
                   where po.ProjectId == projectId
                   join m0 in _db.ProjectItems.AsNoTracking().Where(x => x.ProjectId == projectId) on po.MotherPlantId equals m0.PlantId into mg
                   from m in mg.DefaultIfEmpty()
                   select new { Po = po, MotherTag = m.Tag };

        if (!string.IsNullOrWhiteSpace(query.PlantId))
        {
            var plantId = query.PlantId.Trim();
            rows = rows.Where(r => r.Po.MotherPlantId == plantId || r.Po.FatherPlantId == plantId);
        }
        if (status == "awaitingHarvest") rows = rows.Where(r => !_db.SeedLots.Any(l => l.ProjectId == projectId && l.PollinationId == r.Po.Id));
        if (status == "harvested") rows = rows.Where(r => _db.SeedLots.Any(l => l.ProjectId == projectId && l.PollinationId == r.Po.Id));
        if (search is not null)
        {
            var pattern = InputRules.LikeContains(search);
            var lower = InputRules.LikeContains(search.ToLowerInvariant());
            var esc = InputRules.LikeEscape;
            rows = rows.Where(r =>
                EF.Functions.Like(r.MotherTag!, pattern, esc)
                || (r.Po.MotherRemovedTag != null && EF.Functions.Like(r.Po.MotherRemovedTag.ToLower(), lower, esc))
                || _db.ProjectItems.Any(i => i.ProjectId == projectId && i.PlantId == r.Po.FatherPlantId && EF.Functions.Like(i.Tag, pattern, esc))
                || (r.Po.FatherRemovedTag != null && EF.Functions.Like(r.Po.FatherRemovedTag.ToLower(), lower, esc)));
        }

        var total = await rows.CountAsync();
        var ordered = sort switch
        {
            "created" => rows.OrderByDescending(r => r.Po.CreatedAt).ThenByDescending(r => r.Po.Id),
            "parent" => rows.OrderBy(r => r.MotherTag ?? r.Po.MotherRemovedTag).ThenByDescending(r => r.Po.Id),
            _ => rows.OrderByDescending(r => r.Po.PollinatedOn).ThenByDescending(r => r.Po.Id),
        };
        var pageRows = await ordered.Skip((int)skip).Take(pageSize).Select(r => r.Po).ToListAsync();
        return new PagedResultDto<PollinationDto>
        {
            Items = await SeedAssembler.PollinationsAsync(_db, projectId, pageRows),
            TotalCount = total, Page = page, PageSize = pageSize,
        };
    }

    public async Task<PollinationDto?> GetAsync(string projectId, long id)
    {
        var po = await _db.Pollinations.AsNoTracking().FirstOrDefaultAsync(p => p.ProjectId == projectId && p.Id == id);
        if (po is null) return null;
        var dto = (await SeedAssembler.PollinationsAsync(_db, projectId, new[] { po }))[0];
        var rows = await SeedQueries.Rows(_db, projectId).Where(r => r.Po.Id == id && r.Lot != null)
            .OrderBy(r => r.Lot!.Id).ToListAsync();
        dto.Lots = await SeedAssembler.LotsAsync(_db, projectId, rows);
        return dto;
    }

    // ---- edit ----

    public async Task<PollinationDto?> UpdateAsync(string projectId, long id, PollinationUpdateRequest request)
    {
        if (request.Version is null) throw Invalid("version", "Send the version you saw.");
        var on = SeedRules.Date(request.PollinatedOn, "pollinatedOn");
        var note = SeedRules.Text(request.Note, Pollination.MaxNoteLength, "note", "A note");

        var found = await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            var po = await _db.Pollinations.FirstOrDefaultAsync(p => p.ProjectId == projectId && p.Id == id);
            if (po is null) return false;
            if (po.RowVersion != request.Version) throw ServiceWrites.VersionConflict("pollination");

            // No harvest may come before the pollination.
            var earliest = await _db.SeedLots.Where(l => l.ProjectId == projectId && l.PollinationId == id && l.HarvestedOn != null)
                .MinAsync(l => l.HarvestedOn);
            if (earliest is { } first && on > first)
                throw Invalid("pollinatedOn", "The pollination cannot be later than a harvest of its seed.");

            _db.Entry(po).Property(p => p.RowVersion).OriginalValue = request.Version.Value;
            po.RowVersion = request.Version.Value + 1;
            po.PollinatedOn = on;
            po.Note = note;
            await ServiceWrites.TouchProjectAsync(_db, projectId, DateTime.UtcNow);
            try
            {
                await _db.SaveChangesAsync();
            }
            catch (DbUpdateConcurrencyException)
            {
                // Someone saved first: a real version mismatch (other failures stay write_conflict).
                throw ServiceWrites.VersionConflict("pollination");
            }
            return true;
        });
        return found ? await GetAsync(projectId, id) : null;
    }

    // ---- delete ----

    public async Task<SeedDeleteStatus> DeleteAsync(string projectId, long id, bool confirm, int? expectedLotCount)
    {
        if (confirm && expectedLotCount is null)
            throw Invalid("expectedLotCount", "Send the number of lots you saw.");

        return await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
            // The row lock, then the lots are read: nothing can be added or sown in between.
            var po = await SeedQueries.LockPollinationAsync(_db, projectId, id);
            if (po is null) return SeedDeleteStatus.NotFound;

            var lots = await _db.SeedLots.AsNoTracking()
                .Where(l => l.ProjectId == projectId && l.PollinationId == id)
                .Select(l => new { l.Id, l.SownCount }).ToListAsync();
            var sown = lots.Sum(l => (long)l.SownCount);
            if (sown > 0)
            {
                throw PedigreeException.Conflict(null, PedigreeCodes.HasSowings,
                    $"{SeedRules.Seeds((int)Math.Min(sown, int.MaxValue))} from this pollination were already sown, so it cannot be deleted.");
            }
            if (lots.Count > 0)
            {
                if (!confirm)
                {
                    throw PedigreeException.Conflict(null, PedigreeCodes.HasLots,
                        lots.Count == 1 ? "This pollination has 1 seed lot. Confirm to delete it too." : $"This pollination has {lots.Count} seed lots. Confirm to delete them too.");
                }
                if (lots.Count != expectedLotCount)
                {
                    throw PedigreeException.Conflict(null, PedigreeCodes.HasLots,
                        "The seed lots changed since you looked. Reload and try again.");
                }
                var lotIds = lots.Select(l => l.Id).ToList();
                if (_db.Database.IsRelational())
                {
                    var deleted = await _db.SeedLots.Where(l => l.ProjectId == projectId && lotIds.Contains(l.Id) && l.SownCount == 0).ExecuteDeleteAsync();
                    if (deleted != lotIds.Count) throw ServiceWrites.WriteConflict();
                }
                else
                {
                    _db.SeedLots.RemoveRange(await _db.SeedLots.Where(l => l.ProjectId == projectId && lotIds.Contains(l.Id)).ToListAsync());
                    await _db.SaveChangesAsync();
                }
            }

            await RemovePollinationsAsync(projectId, new List<long> { id });
            if (transaction is not null) await transaction.CommitAsync();
            return SeedDeleteStatus.Deleted;
        });
    }

    // ---- add a lot ----

    public async Task<SeedLotDto?> AddLotAsync(string projectId, long pollinationId, SeedLotRequest request)
    {
        var harvested = SeedRules.OptionalDate(request.HarvestedOn, "harvestedOn");
        var count = SeedRules.Count(request.SeedCount, "seedCount");
        var storage = SeedRules.Text(request.Storage, SeedLimits.MaxStorageLength, "storage", "Storage");
        var note = SeedRules.Text(request.Note, Pollination.MaxNoteLength, "note", "A note");

        var lotId = await ServiceWrites.RunAsync(_db, WriteAttempts, ServiceWrites.WriteConflict, async () =>
        {
            await using var transaction = _db.Database.IsRelational() ? await _db.Database.BeginTransactionAsync() : null;
            await SeedQueries.LockProjectAsync(_db, projectId, DateTime.UtcNow);
            var po = await SeedQueries.LockPollinationAsync(_db, projectId, pollinationId);
            if (po is null) return (long?)null;
            if (harvested is { } day && day < po.PollinatedOn)
                throw Invalid("harvestedOn", "The harvest cannot be before the pollination.");

            if (await _db.SeedLots.CountAsync(l => l.ProjectId == projectId && l.PollinationId == pollinationId) >= _options.MaxLotsPerPollination)
                throw SeedRules.Quota($"A pollination can have up to {_options.MaxLotsPerPollination} seed lots.");
            if (await _db.SeedLots.CountAsync(l => l.ProjectId == projectId) >= _options.MaxLotsPerProject)
                throw SeedRules.Quota($"This project is at its limit of {_options.MaxLotsPerProject} seed lots.");

            var lot = new SeedLot
            {
                ProjectId = projectId, PollinationId = pollinationId, HarvestedOn = harvested, SeedCount = count,
                SownCount = 0, StorageLocation = storage, Note = note, RowVersion = 1, CreatedAt = DateTime.UtcNow,
            };
            _db.SeedLots.Add(lot);
            await _db.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
            return lot.Id;
        });
        return lotId is { } id ? await SeedAssembler.OneLotAsync(_db, projectId, id) : null;
    }

    private static PedigreeException Invalid(string field, string message) =>
        new(field, PedigreeCodes.InvalidInput, message);
}
