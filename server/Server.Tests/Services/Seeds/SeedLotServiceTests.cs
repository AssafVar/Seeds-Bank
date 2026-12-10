using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services.Seeds;

public class SeedLotServiceTests
{
    private const string P = "p1";

    private static async Task<(PollinationServiceTests.Fixture F, List<PollinationDto> Pols)> NewAsync(int count = 3)
    {
        var f = await PollinationServiceTests.NewAsync(count);
        // Pollinated before every harvest date the tests use.
        var pols = (await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 1))).Pollinations;
        return (f, pols);
    }

    private static async Task SetSownAsync(PollinationServiceTests.Fixture f, long lotId, int sown)
    {
        var row = await f.S.Db.SeedLots.SingleAsync(l => l.Id == lotId);
        row.SownCount = sown;
        await f.S.Db.SaveChangesAsync();
        f.S.Db.ChangeTracker.Clear();
    }

    [Fact]
    public async Task Inventory_lists_lots_and_not_harvested_pollinations_with_ids_and_status()
    {
        var (f, pols) = await NewAsync();
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), SeedCount = 10, Storage = "Box B" });
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 5) });
        await f.S.Pollinations.AddLotAsync(P, pols[1].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 3), SeedCount = 0 });

        var page = await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery());

        Assert.Equal(4, page.TotalCount);   // 3 lots + the third pollination, which has none
        Assert.Equal(new[] { "countLater", "empty", "hasSeed", "notHarvested" }, page.Items.Select(i => i.Status).Distinct().OrderBy(x => x));
        var open = page.Items.Single(i => i.LotId is null);
        Assert.Equal(pols[2].Id, open.PollinationId);
        Assert.Equal("notHarvested", open.Status);
        Assert.False(open.CanDelete);
        Assert.All(page.Items, i => Assert.Equal(P, i.ProjectId));
        var lot = page.Items.Single(i => i.Status == "hasSeed");
        Assert.Equal("Box B", lot.Storage);
        Assert.Equal(10, lot.Remaining);
        Assert.Equal(f.Plants[0].Tag, lot.Mother!.Tag);
        Assert.True(lot.IsSelf);
        // F1 selfed gives S2 in the same line.
        Assert.Equal("S", lot.Becomes!.Kind);
        Assert.Equal(2, lot.Becomes.Generation);
        Assert.Equal("S2", lot.Becomes.Label);
        Assert.Equal("Roma", lot.Becomes.LineName);
    }

    [Fact]
    public async Task Inventory_status_filters_search_sort_and_paging()
    {
        var (f, pols) = await NewAsync(count: 4);
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), SeedCount = 10, Storage = "Fridge_2 100%" });
        await f.S.Pollinations.AddLotAsync(P, pols[1].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 9), SeedCount = 30, Storage = "Shed" });
        await f.S.Pollinations.AddLotAsync(P, pols[2].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 5) });
        var q = (Action<SeedLotQuery> set) => { var x = new SeedLotQuery(); set(x); return x; };

        Task<SeedsBank.Server.DTOs.PagedResultDto<SeedLotDto>> Get(Action<SeedLotQuery> set) => f.S.SeedLots.GetInventoryAsync(P, q(set));
        Assert.Equal(2, (await Get(x => x.Status = "hasSeed")).TotalCount);
        Assert.Equal(1, (await Get(x => x.Status = "countLater")).TotalCount);
        Assert.Equal(1, (await Get(x => x.Status = "notHarvested")).TotalCount);
        Assert.Equal(0, (await Get(x => x.Status = "empty")).TotalCount);
        Assert.Equal(1, (await Get(x => x.PollinationId = pols[1].Id)).TotalCount);
        Assert.Equal(1, (await Get(x => x.PlantId = f.Plants[0].PlantId)).TotalCount);

        // % and _ match literally; storage and tags are searchable.
        Assert.Equal(1, (await Get(x => x.Q = "100%")).TotalCount);
        Assert.Equal(1, (await Get(x => x.Q = "_2")).TotalCount);
        Assert.Equal(0, (await Get(x => x.Q = "%")).Items.Count(i => i.Storage == "Shed"));
        Assert.Equal(1, (await Get(x => x.Q = f.Plants[1].Tag)).TotalCount);
        Assert.Equal(1, (await Get(x => x.Q = "shed")).TotalCount);

        // Default order: newest harvest first, no harvest last.
        var byHarvest = (await Get(_ => { })).Items;
        Assert.Equal(new[] { pols[1].Id, pols[2].Id, pols[0].Id, pols[3].Id }, byHarvest.Select(i => i.PollinationId));
        var byRemaining = (await Get(x => x.Sort = "remaining")).Items;
        Assert.Equal(pols[1].Id, byRemaining[0].PollinationId);
        Assert.Equal(pols[0].Id, byRemaining[1].PollinationId);
        var byParent = (await Get(x => x.Sort = "parent")).Items;
        Assert.Equal(byParent.Select(i => i.Mother!.Tag).OrderBy(t => t, StringComparer.OrdinalIgnoreCase), byParent.Select(i => i.Mother!.Tag));
        Assert.Equal(4, (await Get(x => x.Sort = "created")).TotalCount);

        // Paging is stable and covers every row once.
        var p1 = await Get(x => { x.PageSize = 3; x.Page = 1; });
        var p2 = await Get(x => { x.PageSize = 3; x.Page = 2; });
        Assert.Equal(4, p1.TotalCount);
        Assert.Equal(3, p1.Items.Count);
        Assert.Single(p2.Items);
        Assert.Equal(4, p1.Items.Concat(p2.Items).Select(i => i.PollinationId).Distinct().Count());
        Assert.Equal(100, (await Get(x => x.PageSize = 100000)).PageSize);

        await TestServices.Rejects(() => Get(x => x.Status = "bogus"), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => Get(x => x.Sort = "id; drop table"), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => Get(x => x.Q = new string('a', 101)), PedigreeCodes.QueryTooLong);
    }

    [Fact]
    public async Task A_removed_parent_shows_its_tag_and_no_placement()
    {
        var (f, pols) = await NewAsync();
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 5 });
        await f.S.Plants.DeleteAsync(P, f.Plants[0].PlantId, true);

        var row = (await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { PollinationId = pols[0].Id })).Items.Single();

        Assert.True(row.Mother!.Removed);
        Assert.Equal(f.Plants[0].Tag, row.Mother.Tag);
        Assert.Null(row.Becomes);
        Assert.Equal(1, (await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { Q = f.Plants[0].Tag.ToLowerInvariant() })).TotalCount);
    }

    [Fact]
    public async Task Update_changes_the_lot_and_bumps_the_version()
    {
        var (f, pols) = await NewAsync();
        var lot = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 37 }))!;

        var saved = await f.S.SeedLots.UpdateAsync(P, lot.LotId!.Value, new SeedLotUpdateRequest
        { SeedCount = 40, HarvestedOn = new DateOnly(2026, 8, 2), Storage = "Drawer", Note = "good", Version = lot.Version });

        Assert.Equal(40, saved!.SeedCount);
        Assert.Equal("Drawer", saved.Storage);
        Assert.Equal(new DateOnly(2026, 8, 2), saved.HarvestedOn);
        Assert.Equal(lot.Version + 1, saved.Version);
        Assert.Null(await f.S.SeedLots.UpdateAsync(P, 99999, new SeedLotUpdateRequest { Version = 1 }));
    }

    [Fact]
    public async Task Update_refuses_a_count_below_what_was_sown_a_stale_version_and_removing_the_count()
    {
        var (f, pols) = await NewAsync();
        var lot = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 37 }))!;
        var id = lot.LotId!.Value;
        await SetSownAsync(f, id, 20);
        var current = (await f.S.SeedLots.GetAsync(P, id))!;

        var below = await TestServices.Rejects(() => f.S.SeedLots.UpdateAsync(P, id, new SeedLotUpdateRequest { SeedCount = 15, Version = current.Version }), PedigreeCodes.BelowSown, 409);
        Assert.Equal("20 seeds were already sown.", below.Message);
        await TestServices.Rejects(() => f.S.SeedLots.UpdateAsync(P, id, new SeedLotUpdateRequest { SeedCount = null, Version = current.Version }), PedigreeCodes.BelowSown, 409);
        var stale = await TestServices.Rejects(() => f.S.SeedLots.UpdateAsync(P, id, new SeedLotUpdateRequest { SeedCount = 50, Version = current.Version - 1 }), PedigreeCodes.VersionConflict, 409);
        Assert.Contains("seed lot", stale.Message);
        // Exactly what was sown is fine.
        var ok = await f.S.SeedLots.UpdateAsync(P, id, new SeedLotUpdateRequest { SeedCount = 20, Version = current.Version });
        Assert.Equal(0, ok!.Remaining);
        Assert.Equal("empty", ok.Status);
        await TestServices.Rejects(() => f.S.SeedLots.UpdateAsync(P, id, new SeedLotUpdateRequest { SeedCount = 100001, Version = ok.Version }), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.SeedLots.UpdateAsync(P, id, new SeedLotUpdateRequest { SeedCount = 5 }), PedigreeCodes.InvalidInput);
    }

    [Fact]
    public async Task Bulk_counts_set_every_count_or_none()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1) }))!;
        var b = (await f.S.Pollinations.AddLotAsync(P, pols[1].Id, new SeedLotRequest()))!;
        var c = (await f.S.Pollinations.AddLotAsync(P, pols[2].Id, new SeedLotRequest { SeedCount = 9 }))!;
        await SetSownAsync(f, c.LotId!.Value, 5);
        var c2 = (await f.S.SeedLots.GetAsync(P, c.LotId!.Value))!;

        BulkCountsRequest Req(params BulkCountItem[] items) => new() { Items = items.ToList() };
        BulkCountItem Item(SeedLotDto l, int count, int? version = null) => new() { LotId = l.LotId, SeedCount = count, Version = version ?? l.Version };

        var ok = await f.S.SeedLots.SetCountsAsync(P, Req(Item(a, 12), Item(b, 7)));
        Assert.Equal(new[] { 12, 7 }, ok.Items.Select(i => i.SeedCount!.Value));
        Assert.Equal(new DateOnly(2026, 8, 1), ok.Items[0].HarvestedOn);
        Assert.Null(ok.Items[1].HarvestedOn);

        // The third fails (below sown): the first two stay as they were.
        var a2 = ok.Items[0];
        var failure = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Item(a2, 99), Item(c2, 3))), PedigreeCodes.BelowSown, 409);
        Assert.Equal("items[1].seedCount", failure.Field);
        Assert.Equal(12, (await f.S.SeedLots.GetAsync(P, a.LotId!.Value))!.SeedCount);
        var stale = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Item(a2, 99, 1), Item(c2, 9))), PedigreeCodes.VersionConflict, 409);
        Assert.Equal("items[0].version", stale.Field);
        Assert.Equal(12, (await f.S.SeedLots.GetAsync(P, a.LotId!.Value))!.SeedCount);
    }

    [Fact]
    public async Task Bulk_counts_refuse_bad_shapes_duplicates_and_unknown_lots()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest()))!;
        BulkCountItem Item(long id, int count = 5) => new() { LotId = id, SeedCount = count, Version = 1 };
        BulkCountsRequest Req(params BulkCountItem[] items) => new() { Items = items.ToList() };

        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req()), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Enumerable.Range(1, 201).Select(i => Item(i)).ToArray())), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Item(a.LotId!.Value), Item(a.LotId!.Value))), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Item(a.LotId!.Value, -1))), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Item(a.LotId!.Value, 100001))), PedigreeCodes.InvalidInput);
        var unknown = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, Req(Item(a.LotId!.Value), Item(98765))), PedigreeCodes.LotNotFound, 400);
        Assert.Equal("items[1].lotId", unknown.Field);
        Assert.Null((await f.S.SeedLots.GetAsync(P, a.LotId!.Value))!.SeedCount);
    }

    private static BulkCountsRequest BulkReq(params BulkCountItem[] items) => new() { Items = items.ToList() };
    private static BulkCountItem LotItem(SeedLotDto l, int count) => new() { LotId = l.LotId, SeedCount = count, Version = l.Version };
    private static BulkCountItem NewLotItem(long pollinationId, int count, DateOnly? on = null) => new() { PollinationId = pollinationId, SeedCount = count, HarvestedOn = on };

    private static async Task<string> LotsSnapshotAsync(PollinationServiceTests.Fixture f) =>
        System.Text.Json.JsonSerializer.Serialize(await f.S.Db.SeedLots.AsNoTracking().OrderBy(l => l.Id)
            .Select(l => new { l.Id, l.PollinationId, l.HarvestedOn, l.SeedCount, l.RowVersion }).ToListAsync());

    [Fact]
    public async Task Bulk_counts_mix_lot_items_and_pollination_items_in_request_order()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1) }))!;

        var ok = await f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[2].Id, 30, new DateOnly(2026, 8, 3)), LotItem(a, 12), NewLotItem(pols[1].Id, 0)));

        Assert.Equal(new[] { pols[2].Id, pols[0].Id, pols[1].Id }, ok.Items.Select(i => i.PollinationId));
        Assert.Equal(new[] { 30, 12, 0 }, ok.Items.Select(i => i.SeedCount!.Value));
        Assert.All(ok.Items, i => Assert.NotNull(i.LotId));
        Assert.Equal(a.LotId, ok.Items[1].LotId);
        Assert.Equal(new DateOnly(2026, 8, 3), ok.Items[0].HarvestedOn);
        Assert.Equal(1, ok.Items[0].Version);
        Assert.Equal(3, await f.S.Db.SeedLots.CountAsync());
        Assert.Empty((await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { Status = "toCount" })).Items);
    }

    [Fact]
    public async Task A_new_lot_from_bulk_counts_defaults_to_today_and_refuses_a_future_or_early_day()
    {
        var (f, pols) = await NewAsync();
        var created = await f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[0].Id, 5)));
        Assert.Equal(DateOnly.FromDateTime(DateTime.UtcNow), created.Items[0].HarvestedOn);

        var future = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(3);
        var late = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 5, future))), PedigreeCodes.FutureDate, 400);
        Assert.Equal("items[0].harvestedOn", late.Field);
        var early = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 5, new DateOnly(2026, 4, 1)))), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("items[0].harvestedOn", early.Field);
        Assert.Equal(1, await f.S.Db.SeedLots.CountAsync());
    }

    [Fact]
    public async Task Bulk_counts_refuse_a_pollination_that_has_a_lot_and_write_nothing()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1) }))!;
        var before = await LotsSnapshotAsync(f);

        var ex = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 4), LotItem(a, 9), NewLotItem(pols[0].Id, 3))), PedigreeCodes.AlreadyHarvested, 409);
        Assert.Equal("items[2].pollinationId", ex.Field);
        Assert.Equal(before, await LotsSnapshotAsync(f));
    }

    [Fact]
    public async Task Bulk_counts_refuse_unknown_pollinations_bad_shapes_and_duplicates()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest()))!;
        var before = await LotsSnapshotAsync(f);

        var unknown = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 4), NewLotItem(98765, 3))), PedigreeCodes.PollinationNotFound, 400);
        Assert.Equal("items[1].pollinationId", unknown.Field);

        var both = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(new BulkCountItem { LotId = a.LotId, PollinationId = pols[1].Id, SeedCount = 1, Version = 1 })), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("items[0].lotId", both.Field);
        var neither = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 4), new BulkCountItem { SeedCount = 1, Version = 1 })), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("items[1].lotId", neither.Field);

        var dupPollination = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 4), NewLotItem(pols[1].Id, 5))), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("items[1].pollinationId", dupPollination.Field);
        var dupLot = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(LotItem(a, 4), LotItem(a, 5))), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("items[1].lotId", dupLot.Field);

        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(new BulkCountItem { PollinationId = pols[1].Id })), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 100001))), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(new BulkCountItem { LotId = a.LotId, SeedCount = 1 })), PedigreeCodes.InvalidInput, 400);
        Assert.Equal(before, await LotsSnapshotAsync(f));
    }

    [Fact]
    public async Task Bulk_counts_respect_the_project_lot_cap_for_new_lots()
    {
        var f = await PollinationServiceTests.NewAsync(3, options: new PedigreeOptions { MaxLotsPerProject = 2 });
        var pols = (await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 1))).Pollinations;
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[0].Id, 1), NewLotItem(pols[1].Id, 1), NewLotItem(pols[2].Id, 1))), PedigreeCodes.QuotaExceeded, 400);
        Assert.Equal(0, await f.S.Db.SeedLots.CountAsync());
        Assert.Equal(2, (await f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[0].Id, 1), NewLotItem(pols[1].Id, 1)))).Items.Count);
    }

    [Fact]
    public async Task Bulk_counts_refuse_new_lots_that_would_pass_the_cap_by_one_and_write_nothing()
    {
        var f = await PollinationServiceTests.NewAsync(3, options: new PedigreeOptions { MaxLotsPerProject = 2 });
        var pols = (await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 1))).Pollinations;
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 1 });
        var before = await LotsSnapshotAsync(f);

        // 1 existing + 2 new = cap + 1.
        await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 1), NewLotItem(pols[2].Id, 1))), PedigreeCodes.QuotaExceeded, 400);
        Assert.Equal(before, await LotsSnapshotAsync(f));

        // 1 existing + 1 new = the cap: allowed.
        Assert.Single((await f.S.SeedLots.SetCountsAsync(P, BulkReq(NewLotItem(pols[1].Id, 1)))).Items);
    }

    [Fact]
    public async Task The_toCount_filter_is_countLater_and_notHarvested_together()
    {
        var (f, pols) = await NewAsync(count: 4);
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), SeedCount = 10 });   // hasSeed
        await f.S.Pollinations.AddLotAsync(P, pols[1].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 2) });                    // countLater
        await f.S.Pollinations.AddLotAsync(P, pols[2].Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 3), SeedCount = 0 });    // empty
        // pols[3]: notHarvested

        var toCount = await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { Status = "toCount" });
        var later = await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { Status = "countLater" });
        var open = await f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { Status = "notHarvested" });

        Assert.Equal(2, toCount.TotalCount);
        Assert.Equal(later.Items.Concat(open.Items).Select(i => i.PollinationId).Order(), toCount.Items.Select(i => i.PollinationId).Order());
        Assert.Equal(new[] { "countLater", "notHarvested" }, toCount.Items.Select(i => i.Status).Order());
    }

    [Fact]
    public async Task Delete_is_refused_once_seed_was_sown_and_works_otherwise()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 10 }))!;
        var b = (await f.S.Pollinations.AddLotAsync(P, pols[1].Id, new SeedLotRequest { SeedCount = 10 }))!;
        await SetSownAsync(f, a.LotId!.Value, 1);

        var ex = await TestServices.Rejects(() => f.S.SeedLots.DeleteAsync(P, a.LotId!.Value), PedigreeCodes.HasSowings, 409);
        Assert.Contains("already sown", ex.Message);

        Assert.True(await f.S.SeedLots.DeleteAsync(P, b.LotId!.Value));
        Assert.False(await f.S.SeedLots.DeleteAsync(P, b.LotId!.Value));
        Assert.Null(await f.S.SeedLots.GetAsync(P, b.LotId!.Value));
        Assert.Equal(1, await f.S.Db.SeedLots.CountAsync());
        // The pollination stays and is "not harvested" again.
        Assert.Equal("awaitingHarvest", (await f.S.Pollinations.GetAsync(P, pols[1].Id))!.Status);
    }

    [Fact]
    public async Task The_kept_list_carries_selfed_lot_seed_and_sown_totals()
    {
        var (f, pols) = await NewAsync();
        var a = (await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 10 }))!;
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest { SeedCount = 5 });
        await f.S.Pollinations.AddLotAsync(P, pols[0].Id, new SeedLotRequest());
        await SetSownAsync(f, a.LotId!.Value, 4);
        await f.S.SelfAsync(P, f.Pop, new[] { f.Plants[0] }, repeat: true);

        var page = (await f.S.Selection.GetKeptPageAsync(P, f.Pop, 1, 50))!;
        var first = page.Items.Single(i => i.PlantId == f.Plants[0].PlantId);

        Assert.Equal(2, first.SelfedCount);
        Assert.Equal(3, first.LotCount);
        Assert.Equal(15, first.SeedCount);
        Assert.Equal(4, first.SownCount);
        var other = page.Items.First(i => i.PlantId != f.Plants[0].PlantId);
        Assert.Equal((1, 0, 0, 0), (other.SelfedCount, other.LotCount, other.SeedCount, other.SownCount));
        Assert.Equal(2, (await f.S.Selection.GetKeptPlantsAsync(P, f.Pop)).Single(i => i.PlantId == f.Plants[0].PlantId).SelfedCount);
    }
}

public class SeedDatesAndLastUpdateTests
{
    private const string P = "p1";

    [Fact]
    public async Task A_harvest_before_the_pollination_is_refused_everywhere_and_a_pollination_cannot_move_past_a_harvest()
    {
        var f = await PollinationServiceTests.NewAsync();
        var po = (await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 10))).Pollinations[0];

        await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 5, 9) }), PedigreeCodes.InvalidInput);
        var ex = await TestServices.Rejects(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 5, 1) }), PedigreeCodes.InvalidInput, 400);
        Assert.Equal("harvestedOn", ex.Field);
        var lot = (await f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 5, 10), SeedCount = 5 }))!;
        var other = (await f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { SeedCount = 5 }))!;

        var update = await TestServices.Rejects(() => f.S.SeedLots.UpdateAsync(P, lot.LotId!.Value, new SeedLotUpdateRequest { HarvestedOn = new DateOnly(2026, 4, 1), SeedCount = 5, Version = lot.Version }), PedigreeCodes.InvalidInput);
        Assert.Equal("harvestedOn", update.Field);
        var bulk = await TestServices.Rejects(() => f.S.SeedLots.SetCountsAsync(P, new BulkCountsRequest { Items = new()
            { new BulkCountItem { LotId = other.LotId, SeedCount = 9, HarvestedOn = new DateOnly(2026, 1, 1), Version = other.Version } } }), PedigreeCodes.InvalidInput);
        Assert.Equal("items[0].harvestedOn", bulk.Field);
        Assert.Equal(5, (await f.S.SeedLots.GetAsync(P, other.LotId!.Value))!.SeedCount);

        // Moving the pollination later than the harvest is refused; earlier or equal is fine.
        var later = await TestServices.Rejects(() => f.S.Pollinations.UpdateAsync(P, po.Id, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 5, 11), Version = po.Version }), PedigreeCodes.InvalidInput);
        Assert.Equal("pollinatedOn", later.Field);
        var ok = await f.S.Pollinations.UpdateAsync(P, po.Id, new PollinationUpdateRequest { PollinatedOn = new DateOnly(2026, 5, 10), Version = po.Version });
        Assert.NotNull(ok);
    }

    [Fact]
    public async Task Every_lot_write_moves_the_projects_last_update()
    {
        var f = await PollinationServiceTests.NewAsync();
        var po = (await f.S.SelfAsync(P, f.Pop, f.Plants)).Pollinations[0];
        var lot = (await f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest { SeedCount = 5 }))!;

        async Task<DateTime> Stamp()
        {
            f.S.Db.ChangeTracker.Clear();
            return (await f.S.Db.Projects.AsNoTracking().SingleAsync(p => p.ProjectId == P)).LastUpdate;
        }
        async Task Moved(Func<Task> write)
        {
            var before = await Stamp();
            await Task.Delay(15);
            await write();
            Assert.True(await Stamp() > before);
        }

        await Moved(() => f.S.Pollinations.AddLotAsync(P, po.Id, new SeedLotRequest()));
        await Moved(() => f.S.SeedLots.UpdateAsync(P, lot.LotId!.Value, new SeedLotUpdateRequest { SeedCount = 6, Version = lot.Version }));
        var now = (await f.S.SeedLots.GetAsync(P, lot.LotId!.Value))!;
        await Moved(() => f.S.SeedLots.SetCountsAsync(P, new BulkCountsRequest { Items = new() { new BulkCountItem { LotId = lot.LotId, SeedCount = 7, Version = now.Version } } }));
        await Moved(() => f.S.SeedLots.DeleteAsync(P, lot.LotId!.Value));
    }

    [Fact]
    public async Task Replay_with_a_different_date_is_a_mismatch_and_a_long_plant_filter_is_refused()
    {
        var f = await PollinationServiceTests.NewAsync();
        var id = Guid.NewGuid();
        await f.S.SelfAsync(P, f.Pop, f.Plants, id, on: new DateOnly(2026, 5, 10));

        Assert.True((await f.S.SelfAsync(P, f.Pop, f.Plants, id, on: new DateOnly(2026, 5, 10))).Replayed);
        Assert.True((await f.S.SelfAsync(P, f.Pop, f.Plants, id)).Replayed);   // no date named: the same request
        await TestServices.Rejects(() => f.S.SelfAsync(P, f.Pop, f.Plants, id, on: new DateOnly(2026, 5, 11)), PedigreeCodes.BatchMismatch, 409);

        var plantId = new string('x', 256);
        await TestServices.Rejects(() => f.S.SeedLots.GetInventoryAsync(P, new SeedLotQuery { PlantId = plantId }), PedigreeCodes.InvalidInput);
        await TestServices.Rejects(() => f.S.Pollinations.GetPageAsync(P, new PollinationQuery { PlantId = plantId }), PedigreeCodes.InvalidInput);
        Assert.False(Valid(new SeedLotQuery { PlantId = plantId }));
        Assert.False(Valid(new PollinationQuery { PlantId = plantId }));
    }

    private static bool Valid(object o) =>
        System.ComponentModel.DataAnnotations.Validator.TryValidateObject(o, new System.ComponentModel.DataAnnotations.ValidationContext(o), new List<System.ComponentModel.DataAnnotations.ValidationResult>(), true);
}
