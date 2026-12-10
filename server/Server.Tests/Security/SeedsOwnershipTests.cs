using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Security;

// Breeder B uses A's pollination, lot, plant or population ids with B's own
// project. A's rows must not change or show up, and every answer is the one
// for an id that does not exist. (Wrong userId, foreign project, admin and
// signed-out on every route: RouteSweepTests.)
public class SeedsOwnershipTests
{
    private sealed record World(TwoUsers T, int PopA, int PopB, PollinationDto PollA, SeedLotDto LotA, PollinationDto PollB, SeedLotDto LotB);

    private static async Task<World> NewAsync()
    {
        var t = await TwoUsers.CreateAsync();
        var s = t.S;
        var popA = t.AF1.Plants[0].PopulationId;
        await s.KeepAsync(TwoUsers.ProjectA, popA, t.AF1.Plants.ToArray());
        var pollA = (await s.SelfAsync(TwoUsers.ProjectA, popA, t.AF1.Plants.Take(1))).Pollinations[0];
        var lotA = (await s.Pollinations.AddLotAsync(TwoUsers.ProjectA, pollA.Id, new SeedLotRequest { SeedCount = 20, Storage = "A shelf", Note = "A secret note" }))!;

        var bF1 = await s.CrossAsync(TwoUsers.ProjectB, t.B1, t.B2, "Roma B", count: 2);
        var popB = bF1.Plants[0].PopulationId;
        await s.KeepAsync(TwoUsers.ProjectB, popB, bF1.Plants.ToArray());
        var pollB = (await s.SelfAsync(TwoUsers.ProjectB, popB, bF1.Plants.Take(1))).Pollinations[0];
        var lotB = (await s.Pollinations.AddLotAsync(TwoUsers.ProjectB, pollB.Id, new SeedLotRequest { SeedCount = 5 }))!;
        return new World(t, popA, popB, pollA, lotA, pollB, lotB);
    }

    private static async Task<string> SeedSnapshotAsync(TwoUsers t, string project) =>
        JsonSerializer.Serialize(new
        {
            Pollinations = await t.S.Db.Pollinations.AsNoTracking().Where(p => p.ProjectId == project).OrderBy(p => p.Id).ToListAsync(),
            Lots = await t.S.Db.SeedLots.AsNoTracking().Where(l => l.ProjectId == project).OrderBy(l => l.Id)
                .Select(l => new { l.Id, l.PollinationId, l.HarvestedOn, l.SeedCount, l.SownCount, l.StorageLocation, l.Note, l.RowVersion }).ToListAsync(),
        });

    private static async Task<PedigreeException> Thrown(Func<Task> action)
    {
        var ex = await Assert.ThrowsAsync<PedigreeException>(action);
        return ex;
    }

    [Fact]
    public async Task B_cannot_read_edit_or_delete_As_rows_through_B_projects()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var before = await SeedSnapshotAsync(w.T, TwoUsers.ProjectA);

        foreach (var project in new[] { TwoUsers.ProjectB, TwoUsers.ProjectB2 })
        {
            Assert.Null(await s.Pollinations.GetAsync(project, w.PollA.Id));
            Assert.Null(await s.Pollinations.UpdateAsync(project, w.PollA.Id, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 1, 1), Note = "hijack", Version = w.PollA.Version }));
            Assert.Equal(SeedDeleteStatus.NotFound, await s.Pollinations.DeleteAsync(project, w.PollA.Id, true, 1));
            Assert.Null(await s.Pollinations.AddLotAsync(project, w.PollA.Id, new SeedLotRequest { SeedCount = 1 }));
            Assert.False(await s.Pollinations.UndoBatchAsync(project, w.PollA.BatchId!.Value));
            Assert.Null(await s.SeedLots.GetAsync(project, w.LotA.LotId!.Value));
            Assert.Null(await s.SeedLots.UpdateAsync(project, w.LotA.LotId!.Value, new SeedLotUpdateRequest { SeedCount = 0, Note = "hijack", Version = w.LotA.Version }));
            Assert.False(await s.SeedLots.DeleteAsync(project, w.LotA.LotId!.Value));
        }

        Assert.Equal(before, await SeedSnapshotAsync(w.T, TwoUsers.ProjectA));
    }

    [Fact]
    public async Task As_ids_in_Bs_body_give_the_same_400_as_unknown_ids_and_write_nothing()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var beforeA = await SeedSnapshotAsync(w.T, TwoUsers.ProjectA);
        var beforeB = await SeedSnapshotAsync(w.T, TwoUsers.ProjectB);
        var bPlant = w.T.B1;
        var aPlant = w.T.AF1.Plants[1].PlantId;

        // A plant of A, then an unknown plant: the same answer apart from the id the caller sent.
        SelfBatchRequest Req(string id) => new() { PlantIds = new() { id }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.PopB };
        var foreign = await Thrown(() => s.Pollinations.SelfBatchAsync(TwoUsers.ProjectB, Req(aPlant)));
        var unknown = await Thrown(() => s.Pollinations.SelfBatchAsync(TwoUsers.ProjectB, Req("not-a-real-id-zzzzzzzzzzzzzzzzzzzzzzzzzzzz")));
        Assert.Equal((400, "parent_not_found", "plantIds"), (foreign.StatusCode, foreign.Code, foreign.Field));
        Assert.Equal((unknown.StatusCode, unknown.Code, unknown.Field), (foreign.StatusCode, foreign.Code, foreign.Field));
        Assert.Equal(unknown.Message.Replace("not-a-real-id-zzzzzzzzzzzzzzzzzzzzzzzzzzzz", "<id>"), foreign.Message.Replace(aPlant, "<id>"));
        Assert.Null(foreign.PlantIds);

        // A's population as B's "kept in" population is the same as an unknown population.
        var pop = await Thrown(() => s.Pollinations.SelfBatchAsync(TwoUsers.ProjectB, new SelfBatchRequest
        { PlantIds = new() { bPlant.PlantId }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = w.PopA }));
        var popUnknown = await Thrown(() => s.Pollinations.SelfBatchAsync(TwoUsers.ProjectB, new SelfBatchRequest
        { PlantIds = new() { bPlant.PlantId }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 987654 }));
        Assert.Equal((popUnknown.StatusCode, popUnknown.Code, popUnknown.Field, popUnknown.Message), (pop.StatusCode, pop.Code, pop.Field, pop.Message));

        // A lot of A in B's bulk counts, mixed with B's own lot: refused, and B's own lot is unchanged too.
        BulkCountsRequest Bulk(long foreignId) => new()
        {
            Items = new()
            {
                new BulkCountItem { LotId = w.LotB.LotId, SeedCount = 99, Version = w.LotB.Version },
                new BulkCountItem { LotId = foreignId, SeedCount = 0, Version = 1 },
            },
        };
        var lotForeign = await Thrown(() => s.SeedLots.SetCountsAsync(TwoUsers.ProjectB, Bulk(w.LotA.LotId!.Value)));
        var lotUnknown = await Thrown(() => s.SeedLots.SetCountsAsync(TwoUsers.ProjectB, Bulk(987654321)));
        Assert.Equal((400, "lot_not_found", "items[1].lotId"), (lotForeign.StatusCode, lotForeign.Code, lotForeign.Field));
        Assert.Equal((lotUnknown.StatusCode, lotUnknown.Code, lotUnknown.Field, lotUnknown.Message), (lotForeign.StatusCode, lotForeign.Code, lotForeign.Field, lotForeign.Message));

        // A's pollination as a Harvest day item in B's project is the same as an unknown pollination.
        BulkCountsRequest BulkPollination(long id) => new()
        {
            Items = new() { new BulkCountItem { PollinationId = id, SeedCount = 5 } },
        };
        var poForeign = await Thrown(() => s.SeedLots.SetCountsAsync(TwoUsers.ProjectB, BulkPollination(w.PollA.Id)));
        var poUnknown = await Thrown(() => s.SeedLots.SetCountsAsync(TwoUsers.ProjectB, BulkPollination(987654321)));
        Assert.Equal((400, "pollination_not_found", "items[0].pollinationId"), (poForeign.StatusCode, poForeign.Code, poForeign.Field));
        Assert.Equal((poUnknown.StatusCode, poUnknown.Code, poUnknown.Field, poUnknown.Message), (poForeign.StatusCode, poForeign.Code, poForeign.Field, poForeign.Message));

        Assert.Equal(beforeA, await SeedSnapshotAsync(w.T, TwoUsers.ProjectA));
        Assert.Equal(beforeB, await SeedSnapshotAsync(w.T, TwoUsers.ProjectB));
    }

    [Fact]
    public async Task A_tags_notes_and_storage_never_show_up_in_Bs_reads_or_searches()
    {
        var w = await NewAsync();
        var s = w.T.S;
        var aTag = w.T.AF1.Plants[0].Tag;

        var inventory = await s.SeedLots.GetInventoryAsync(TwoUsers.ProjectB, new SeedLotQuery());
        var pollinations = await s.Pollinations.GetPageAsync(TwoUsers.ProjectB, new PollinationQuery());
        var json = JsonSerializer.Serialize(new { inventory, pollinations });
        foreach (var secret in new[] { TwoUsers.SecretTag, aTag, "A shelf", "A secret note", w.T.AF1.Plants[0].PlantId })
        {
            Assert.DoesNotContain(secret, json);
        }
        Assert.All(inventory.Items, i => Assert.Equal(TwoUsers.ProjectB, i.ProjectId));

        // Searching for A's tag and storage finds nothing in B's project; filters by A's ids too.
        Assert.Equal(0, (await s.SeedLots.GetInventoryAsync(TwoUsers.ProjectB, new SeedLotQuery { Q = aTag })).TotalCount);
        Assert.Equal(0, (await s.SeedLots.GetInventoryAsync(TwoUsers.ProjectB, new SeedLotQuery { Q = "A shelf" })).TotalCount);
        Assert.Equal(0, (await s.SeedLots.GetInventoryAsync(TwoUsers.ProjectB, new SeedLotQuery { PlantId = w.T.AF1.Plants[0].PlantId })).TotalCount);
        Assert.Equal(0, (await s.Pollinations.GetPageAsync(TwoUsers.ProjectB, new PollinationQuery { Q = aTag })).TotalCount);
        Assert.Equal(0, (await s.Pollinations.GetPageAsync(TwoUsers.ProjectB, new PollinationQuery { PlantId = w.T.AF1.Plants[0].PlantId })).TotalCount);
        Assert.Equal(0, (await s.SeedLots.GetInventoryAsync(TwoUsers.ProjectB, new SeedLotQuery { PollinationId = w.PollA.Id })).TotalCount);
        // And the kept list of B's own population counts only B's seed.
        var kept = (await s.Selection.GetKeptPageAsync(TwoUsers.ProjectB, w.PopB, 1, 50))!;
        Assert.Equal(1, kept.Items.Sum(i => i.SelfedCount));
        Assert.Null(await s.Selection.GetKeptPageAsync(TwoUsers.ProjectB, w.PopA, 1, 50));
    }

    [Fact]
    public async Task The_same_client_batch_id_works_independently_for_two_users()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        var s = w.T.S;
        var bPlants = (await s.Plants.GetPlantsAsync(TwoUsers.ProjectB, new PlantListQuery { PageSize = 100 })).Items.Where(p => p.PopulationId == w.PopB).ToList();

        var a = await s.Pollinations.SelfBatchAsync(TwoUsers.ProjectA, new SelfBatchRequest { PlantIds = new() { w.T.AF1.Plants[1].PlantId }, ClientBatchId = id, ExpectKeepInPopulationId = w.PopA });
        var b = await s.Pollinations.SelfBatchAsync(TwoUsers.ProjectB, new SelfBatchRequest { PlantIds = new() { bPlants[1].PlantId }, ClientBatchId = id, ExpectKeepInPopulationId = w.PopB });

        Assert.False(a.Replayed);
        Assert.False(b.Replayed);
        Assert.Equal(TwoUsers.ProjectA, a.Pollinations.Single().ProjectId);
        Assert.Equal(TwoUsers.ProjectB, b.Pollinations.Single().ProjectId);
        // B cannot undo A's batch by its id; A's batch stays.
        Assert.False(await s.Pollinations.UndoBatchAsync("no-such-project", id));
        Assert.True(await s.Pollinations.UndoBatchAsync(TwoUsers.ProjectB, id));
        Assert.Equal(1, await s.Db.Pollinations.CountAsync(p => p.ProjectId == TwoUsers.ProjectA && p.BatchId == id));
    }

    [Fact]
    public void The_seed_services_are_never_reachable_through_an_admin_only_route()
    {
        // No controller with an AdminOnly route takes the seed services, and none
        // takes a service that is built on the database context except the ones listed.
        var admin = typeof(SeedsBank.Server.Controllers.PollinationsController).Assembly.GetTypes()
            .Where(t => typeof(Microsoft.AspNetCore.Mvc.ControllerBase).IsAssignableFrom(t))
            .Where(t => t.GetCustomAttributes(true).OfType<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>().Any(a => a.Policy == "AdminOnly")
                || t.GetMethods().Any(m => m.GetCustomAttributes(true).OfType<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>().Any(a => a.Policy == "AdminOnly")))
            .ToList();
        Assert.NotEmpty(admin);

        var injected = admin.SelectMany(t => t.GetConstructors().SelectMany(c => c.GetParameters()).Select(p => p.ParameterType)).Distinct().ToList();
        Assert.DoesNotContain(typeof(IPollinationService), injected);
        Assert.DoesNotContain(typeof(ISeedLotService), injected);
        Assert.DoesNotContain(typeof(ISelectionService), injected);
        Assert.DoesNotContain(typeof(SeedsBank.Server.Data.AppDbContext), injected);

        // The injected types, pinned: a new dependency on an admin controller has to be looked at here.
        var allowed = new[]
        {
            typeof(IAuthService), typeof(IVegetableVarietyService), typeof(IWorkerService), typeof(ISiteContentService),
            typeof(INewsService), typeof(IFieldService), typeof(IFieldWorkLogService), typeof(IProjectsService),
            typeof(IHomeService), typeof(IFieldBoardService), typeof(IJwtTokenService),
        };
        var unexpected = injected.Where(t => !allowed.Contains(t) && !t.Namespace!.StartsWith("Microsoft")).Select(t => t.Name).ToList();
        Assert.True(unexpected.Count == 0, "Admin controllers now depend on: " + string.Join(", ", unexpected));
    }
}
