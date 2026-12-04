using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services.Seeds;

public class PollinationServiceTests
{
    private const string P = "p1";

    public sealed record Fixture(TestServices S, int Pop, List<PlantDto> Plants);

    // Two founders, an F1 of `count` plants, all kept.
    public static async Task<Fixture> NewAsync(int count = 3, PedigreeOptions? options = null)
    {
        var s = TestServices.Create(options);
        await s.ProjectAsync("u1", P);
        var a = await s.FounderAsync(P);
        var b = await s.FounderAsync(P);
        var f1 = await s.CrossAsync(P, a, b, "Roma", count: count);
        var pop = f1.Plants[0].PopulationId;
        await s.KeepAsync(P, pop, f1.Plants.ToArray());
        return new Fixture(s, pop, f1.Plants);
    }

    [Fact]
    public async Task Mark_selfed_creates_one_self_pollination_per_plant_and_no_plants()
    {
        var f = await NewAsync();
        var plantsBefore = await f.S.Db.ProjectItems.CountAsync();

        var result = await f.S.SelfAsync(P, f.Pop, f.Plants);

        Assert.False(result.Replayed);
        Assert.Equal(3, result.Pollinations.Count);
        Assert.All(result.Pollinations, p =>
        {
            Assert.True(p.IsSelf);
            Assert.Equal(p.Mother!.PlantId, p.Father!.PlantId);
            Assert.Equal("awaitingHarvest", p.Status);
            Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow), p.PollinatedOn);
        });
        Assert.Equal(plantsBefore, await f.S.Db.ProjectItems.CountAsync());
    }

    [Fact]
    public async Task A_future_date_is_refused_and_a_past_date_is_kept()
    {
        var f = await NewAsync();
        await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants, on: DateOnly.FromDateTime(DateTime.UtcNow).AddDays(5)), PedigreeCodes.FutureDate);
        await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(1800, 1, 1)), PedigreeCodes.InvalidInput);
        var ok = await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 12));
        Assert.All(ok.Pollinations, p => Assert.Equal(new DateOnly(2026, 5, 12), p.PollinatedOn));
        Assert.Equal(3, await f.S.Db.Pollinations.CountAsync());
    }

    [Fact]
    public async Task Bad_shapes_are_refused_before_anything_is_written()
    {
        var f = await NewAsync();
        var one = f.Plants[0].PlantId;
        SelfBatchRequest Req(List<string> ids, Guid? id = null, int? pop = null) =>
            new() { PlantIds = ids, ClientBatchId = id ?? Guid.NewGuid(), ExpectKeepInPopulationId = pop ?? f.Pop };

        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(new())), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(new() { " " })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(new() { one, one })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(new() { new string('x', 256) })), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(Enumerable.Range(0, 1001).Select(i => "p" + i).ToList())), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(new() { one }, Guid.Empty)), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, new SelfBatchRequest { PlantIds = new() { one }, ClientBatchId = Guid.NewGuid() }), PedigreeCodes.InvalidInput);
        // An unknown population answers like a missing one.
        var missing = await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, new SelfBatchRequest { PlantIds = new() { one }, ClientBatchId = Guid.NewGuid() }), PedigreeCodes.InvalidInput);
        var unknown = await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, Req(new() { one }, pop: 99999)), PedigreeCodes.InvalidInput);
        Assert.Equal(missing.Message, unknown.Message);
        Assert.Equal(missing.Code, unknown.Code);
        Assert.Empty(await f.S.Db.Pollinations.ToListAsync());
    }

    [Fact]
    public async Task An_unknown_plant_is_a_400_parent_not_found_and_nothing_is_written()
    {
        var f = await NewAsync();
        var ex = await TestServices.Rejects(() => f.S.Pollinations.SelfBatchAsync(P, new SelfBatchRequest
        {
            PlantIds = new() { f.Plants[0].PlantId, "no-such-plant" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = f.Pop,
        }), PedigreeCodes.ParentNotFound, 400);
        Assert.Contains("no-such-plant", ex.Message);
        Assert.Empty(await f.S.Db.Pollinations.ToListAsync());
    }

    [Fact]
    public async Task Replay_of_the_same_request_returns_the_same_rows_and_a_different_set_is_a_mismatch()
    {
        var f = await NewAsync();
        var id = Guid.NewGuid();
        var first = await f.S.SelfAsync(P, f.Pop, f.Plants, id);

        var again = await f.S.SelfAsync(P, f.Pop, f.Plants, id);

        Assert.True(again.Replayed);
        Assert.Equal(first.Pollinations.Select(p => p.Id), again.Pollinations.Select(p => p.Id));
        Assert.Equal(3, await f.S.Db.Pollinations.CountAsync());
        await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants.Take(2), id), PedigreeCodes.BatchMismatch, 409);
    }

    [Fact]
    public async Task Replay_comes_before_the_already_selfed_check()
    {
        var f = await NewAsync();
        var id = Guid.NewGuid();
        await f.S.SelfAsync(P, f.Pop, f.Plants, id);
        Assert.True((await f.S.SelfAsync(P, f.Pop, f.Plants, id)).Replayed);
        await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants), PedigreeCodes.AlreadySelfed, 409);
    }

    [Fact]
    public async Task Already_selfed_names_the_plants_and_writes_nothing_and_allow_repeat_records_anyway()
    {
        var f = await NewAsync();
        await f.S.SelfAsync(P, f.Pop, f.Plants.Take(1));

        var ex = await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants), PedigreeCodes.AlreadySelfed, 409);

        Assert.Equal(new[] { f.Plants[0].PlantId }, ex.PlantIds);
        Assert.Equal(1, await f.S.Db.Pollinations.CountAsync());

        var repeated = await f.S.SelfAsync(P, f.Pop, f.Plants, repeat: true);
        Assert.Equal(3, repeated.Pollinations.Count);
        Assert.Equal(4, await f.S.Db.Pollinations.CountAsync());
    }

    [Fact]
    public async Task A_plant_that_is_not_kept_or_is_in_another_population_gives_not_kept_and_writes_nothing()
    {
        var f = await NewAsync();
        await f.S.Selection.SetDecisionAsync(P, f.Pop, f.Plants[1].PlantId, new SetDecisionRequest { Decision = "discard" });
        var founder = await f.S.FounderAsync(P);

        var ex = await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants.Append(founder)), PedigreeCodes.NotKept, 409);

        Assert.Equal(new[] { f.Plants[1].PlantId, founder.PlantId }, ex.PlantIds);
        Assert.Empty(await f.S.Db.Pollinations.ToListAsync());
    }

    [Fact]
    public async Task The_pollination_cap_is_enforced()
    {
        var f = await NewAsync(options: new PedigreeOptions { MaxPollinationsPerProject = 4 });
        await f.S.SelfAsync(P, f.Pop, f.Plants);
        await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants, repeat: true), PedigreeCodes.QuotaExceeded, 400);
        Assert.Equal(3, await f.S.Db.Pollinations.CountAsync());
    }

    [Fact]
    public async Task Undo_batch_removes_the_batch_and_is_refused_once_a_lot_exists()
    {
        var f = await NewAsync();
        var id = Guid.NewGuid();
        var batch = await f.S.SelfAsync(P, f.Pop, f.Plants, id);

        Assert.True(await f.S.Pollinations.UndoBatchAsync(P, id));
        Assert.Empty(await f.S.Db.Pollinations.ToListAsync());
        Assert.False(await f.S.Pollinations.UndoBatchAsync(P, id));

        var second = Guid.NewGuid();
        var again = await f.S.SelfAsync(P, f.Pop, f.Plants, second);
        await f.S.Pollinations.AddLotAsync(P, again.Pollinations[1].Id, new SeedLotRequest { SeedCount = 5 });
        await TestServices.Rejects(() => f.S.Pollinations.UndoBatchAsync(P, second), PedigreeCodes.HasLots, 409);
        Assert.Equal(3, await f.S.Db.Pollinations.CountAsync());
        Assert.Equal(1, await f.S.Db.SeedLots.CountAsync());
        Assert.NotEmpty(batch.Pollinations);
    }

    [Fact]
    public async Task Update_changes_date_and_note_and_a_stale_version_is_a_named_conflict()
    {
        var f = await NewAsync();
        var po = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations[0];

        var saved = await f.S.Pollinations.UpdateAsync(P, po.Id, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 4, 1), Note = " fruit 2 ", Version = po.Version });

        Assert.Equal(new DateOnly(2026, 4, 1), saved!.PollinatedOn);
        Assert.Equal("fruit 2", saved.Note);
        Assert.Equal(po.Version + 1, saved.Version);
        var ex = await TestServices.Rejects(() => f.S.Pollinations.UpdateAsync(P, po.Id, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 4, 2), Version = po.Version }), PedigreeCodes.VersionConflict, 409);
        Assert.Contains("pollination", ex.Message);
        Assert.Null(await f.S.Pollinations.UpdateAsync(P, 99999, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 4, 2), Version = 1 }));
        await TestServices.Rejects(() => f.S.Pollinations.UpdateAsync(P, po.Id, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 4, 2), Version = saved.Version, Note = "a​b" }), PedigreeCodes.InvalidInput);
    }

    [Fact]
    public async Task Delete_matrix_no_lots_unsown_lots_and_sown_lots()
    {
        var f = await NewAsync();
        var list = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations;

        // No lots: deleted without confirm.
        Assert.Equal(SeedDeleteStatus.Deleted, await f.S.Pollinations.DeleteAsync(P, list[0].Id, false, null));
        Assert.Equal(SeedDeleteStatus.NotFound, await f.S.Pollinations.DeleteAsync(P, list[0].Id, false, null));

        // Unsown lots need confirm and the exact lot count.
        await f.S.Pollinations.AddLotAsync(P, list[1].Id, new SeedLotRequest { SeedCount = 5 });
        await f.S.Pollinations.AddLotAsync(P, list[1].Id, new SeedLotRequest());
        await TestServices.Rejects(() => f.S.Pollinations.DeleteAsync(P, list[1].Id, false, null), PedigreeCodes.HasLots, 409);
        await TestServices.Rejects(() => f.S.Pollinations.DeleteAsync(P, list[1].Id, true, 1), PedigreeCodes.HasLots, 409);
        await TestServices.Rejects(() => f.S.Pollinations.DeleteAsync(P, list[1].Id, true, null), PedigreeCodes.InvalidInput, 400);
        Assert.Equal(2, await f.S.Db.SeedLots.CountAsync());
        Assert.Equal(SeedDeleteStatus.Deleted, await f.S.Pollinations.DeleteAsync(P, list[1].Id, true, 2));
        Assert.Equal(0, await f.S.Db.SeedLots.CountAsync());

        // A sown lot blocks the delete.
        var lot = (await f.S.Pollinations.AddLotAsync(P, list[2].Id, new SeedLotRequest { SeedCount = 10 }))!;
        var row = await f.S.Db.SeedLots.SingleAsync(l => l.Id == lot.LotId);
        row.SownCount = 4;
        await f.S.Db.SaveChangesAsync();
        await TestServices.Rejects(() => f.S.Pollinations.DeleteAsync(P, list[2].Id, true, 1), PedigreeCodes.HasSowings, 409);
        Assert.Equal(1, await f.S.Db.SeedLots.CountAsync());
    }

    [Fact]
    public async Task Lots_several_per_pollination_count_later_and_the_cap()
    {
        var f = await NewAsync(options: new PedigreeOptions { MaxLotsPerPollination = 3, MaxLotsPerProject = 4 });
        var list = (await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 1))).Pollinations;
        var id = list[0].Id;

        var later = await f.S.Pollinations.AddLotAsync(P, id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), Storage = " Fridge 2 " });
        Assert.Equal("countLater", later!.Status);
        Assert.Null(later.Remaining);
        Assert.Equal("Fridge 2", later.Storage);
        var counted = await f.S.Pollinations.AddLotAsync(P, id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 2), SeedCount = 37 });
        Assert.Equal(37, counted!.Remaining);
        Assert.Equal("hasSeed", counted.Status);
        await f.S.Pollinations.AddLotAsync(P, id, new SeedLotRequest());

        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, id, new SeedLotRequest { SeedCount = 1 }), PedigreeCodes.QuotaExceeded, 400);
        await f.S.Pollinations.AddLotAsync(P, list[1].Id, new SeedLotRequest { SeedCount = 1 });
        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, list[2].Id, new SeedLotRequest { SeedCount = 1 }), PedigreeCodes.QuotaExceeded, 400);

        var one = (await f.S.Pollinations.GetAsync(P, id))!;
        Assert.Equal(3, one.LotCount);
        Assert.Equal(2, one.UncountedLotCount);
        Assert.Equal(37, one.SeedCount);
        Assert.Equal(3, one.Lots!.Count);
        Assert.Null(await f.S.Pollinations.AddLotAsync(P, 99999, new SeedLotRequest()));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(100001)]
    public async Task Count_bounds_are_enforced_by_the_service(int count)
    {
        var f = await NewAsync();
        var po = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations[0];
        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { SeedCount = count }), PedigreeCodes.InvalidInput, 400);
        Assert.Equal(0, await f.S.Db.SeedLots.CountAsync());
    }

    [Fact]
    public async Task Lot_text_and_dates_are_checked()
    {
        var f = await NewAsync();
        var po = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations[0];
        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { Storage = new string('x', 101) }), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { Note = "bad‮text" }), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { HarvestedOn = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(9) }), PedigreeCodes.FutureDate);
        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { HarvestedOn = new DateOnly(1850, 1, 1) }), PedigreeCodes.InvalidInput);
    }

    [Fact]
    public async Task List_filters_by_status_plant_and_search_and_pages()
    {
        var f = await NewAsync(count: 5);
        var list = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations;
        await f.S.Pollinations.AddLotAsync(P, list[0].Id, new SeedLotRequest { SeedCount = 3 });

        var all = await f.S.Pollinations.GetPageAsync(P, new PollinationQuery { PageSize = 2 });
        Assert.Equal(5, all.TotalCount);
        Assert.Equal(2, all.Items.Count);
        Assert.Equal(1, (await f.S.Pollinations.GetPageAsync(P, new PollinationQuery { Status = "harvested" })).TotalCount);
        Assert.Equal(4, (await f.S.Pollinations.GetPageAsync(P, new PollinationQuery { Status = "awaitingHarvest" })).TotalCount);
        Assert.Equal(1, (await f.S.Pollinations.GetPageAsync(P, new PollinationQuery { PlantId = f.Plants[2].PlantId })).TotalCount);
        Assert.Equal(1, (await f.S.Pollinations.GetPageAsync(P, new PollinationQuery { Q = f.Plants[3].Tag })).TotalCount);
        Assert.Equal(0, (await f.S.Pollinations.GetPageAsync(P, new PollinationQuery { Q = "%" })).TotalCount);
        await TestServices.Rejects(() => f.S.Pollinations.GetPageAsync(P, new PollinationQuery { Status = "x'; --" }), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.GetPageAsync(P, new PollinationQuery { Sort = "tag" }), PedigreeCodes.InvalidInput);
    }

    [Fact]
    public async Task Deleting_a_parent_keeps_the_pollination_with_the_removed_tag()
    {
        var f = await NewAsync();
        var list = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations;
        var plant = f.Plants[0];

        await f.S.Plants.DeleteAsync(P, plant.PlantId, confirm: true);

        var po = await f.S.Pollinations.GetAsync(P, list.Single(p => p.Mother!.PlantId == plant.PlantId).Id);
        Assert.True(po!.Mother!.Removed);
        Assert.Null(po.Mother.PlantId);
        Assert.Equal(plant.Tag, po.Mother.Tag);
        Assert.True(po.Father!.Removed);
        Assert.True(po.IsSelf);
        Assert.Equal(3, await f.S.Db.Pollinations.CountAsync());
    }
}
