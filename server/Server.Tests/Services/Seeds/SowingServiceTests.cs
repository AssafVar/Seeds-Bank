using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services.Seeds;

public class SowingServiceTests
{
    private const string P = "p1";

    // An F1 line "Roma" of `plants` kept plants, each selfed, each with one counted lot.
    public sealed record World(TestServices S, int Pop, List<PlantDto> Plants, List<long> Lots);

    public static async Task<World> NewAsync(int plants = 3, int seeds = 20, PedigreeOptions? options = null)
    {
        var f = await PollinationServiceTests.NewAsync(plants, options);
        var pols = (await f.S.SelfAsync(P, f.Pop, f.Plants, on: new DateOnly(2026, 5, 1))).Pollinations;
        var lots = new List<long>();
        foreach (var plant in f.Plants)
        {
            var pol = pols.Single(x => x.Mother!.PlantId == plant.PlantId);
            var lot = await f.S.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1), SeedCount = seeds });
            lots.Add(lot!.LotId!.Value);
        }
        return new World(f.S, f.Pop, f.Plants, lots);
    }

    private static Task<PedigreeException> Rejects(Func<Task> action, string code, int? status = null) => TestServices.Rejects(action, code, status);

    private static async Task<List<ProjectItem>> SeedlingsAsync(TestServices s, long sowingId)
    {
        var items = await s.Db.SowingItems.Where(i => i.SowingId == sowingId).Select(i => (long?)i.Id).ToListAsync();
        return await s.Db.ProjectItems.AsNoTracking().Where(i => items.Contains(i.SowingItemId)).OrderBy(i => i.CreatedAt).ThenBy(i => i.Tag).ToListAsync();
    }

    private static async Task<int> SownAsync(TestServices s, long lot) =>
        await s.Db.SeedLots.AsNoTracking().Where(l => l.Id == lot).Select(l => l.SownCount).SingleAsync();

    // ---- sowing ----

    [Fact]
    public async Task An_F1_self_becomes_S2_in_the_same_line_with_consecutive_tags_and_the_parents()
    {
        var w = await NewAsync();
        var result = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 4)));

        Assert.False(result.Replayed);
        Assert.Equal(4, result.Total);
        var population = Assert.Single(result.Populations);
        Assert.Equal("S2", population.Label);
        Assert.Equal("Roma", population.LineName);
        Assert.Equal("Spring 2027 · No field yet", population.Name);
        Assert.True(population.Created);
        Assert.False(population.CreatedLine);
        Assert.Equal(4, population.PlantCount);
        // The line already numbered its three F1 plants.
        Assert.EndsWith("-S2-004", population.FirstTag);
        Assert.EndsWith("-S2-007", population.LastTag);
        Assert.Equal(16, Assert.Single(result.Items).Remaining);
        Assert.True(result.CanUndo);

        var seedlings = await SeedlingsAsync(w.S, result.Id);
        Assert.Equal(4, seedlings.Count);
        Assert.All(seedlings, p =>
        {
            Assert.Equal(w.Plants[0].PlantId, p.MotherPlantId);
            Assert.Equal(w.Plants[0].PlantId, p.FatherPlantId);
            Assert.Equal(1, p.RowVersion);
        });
        Assert.Equal(4, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(4, await w.S.Db.SowingItems.SumAsync(i => i.Quantity));
    }

    [Fact]
    public async Task Sowing_gives_the_same_line_population_kind_generation_and_tags_as_create()
    {
        var w = await NewAsync();
        var other = await NewAsync();   // a second, identical project world

        var sown = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 3)));
        var created = await other.S.Plants.CreateAsync(P, new CreatePlantsRequest
        {
            MotherPlantId = other.Plants[0].PlantId, FatherPlantId = other.Plants[0].PlantId, Season = "Spring", Year = 2027, Count = 3,
        });

        var mine = await SeedlingsAsync(w.S, sown.Id);
        Assert.Equal(created.Plants.Select(p => p.Tag).OrderBy(t => t), mine.Select(p => p.Tag).OrderBy(t => t));
        var pop = await w.S.Db.Populations.Include(p => p.Line).SingleAsync(p => p.Id == mine[0].PopulationId);
        Assert.Equal(created.Plants[0].Kind, pop.Kind.ToString());
        Assert.Equal(created.Plants[0].Generation, pop.Generation);
        Assert.Equal(created.Line.Name, pop.Line.Name);
        Assert.Equal(created.Plants[0].Label, TagFormatter.Label(pop.Kind!.Value, pop.Generation!.Value));
    }

    [Fact]
    public async Task Several_lots_get_consecutive_tags_in_the_order_listed_and_the_right_parent_each()
    {
        var w = await NewAsync();
        var result = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[2], 2), (w.Lots[0], 3)));

        var population = Assert.Single(result.Populations);
        Assert.Equal(5, population.PlantCount);
        var items = await w.S.Db.SowingItems.AsNoTracking().Where(i => i.SowingId == result.Id).ToListAsync();
        var byLot = items.ToDictionary(i => i.LotId, i => i.Id);
        var seedlings = (await SeedlingsAsync(w.S, result.Id)).OrderBy(p => p.Tag).ToList();

        // Lots keep the order they were listed in: the first lot's plants take the first tags.
        Assert.All(seedlings.Take(2), p => { Assert.Equal(w.Plants[2].PlantId, p.MotherPlantId); Assert.Equal(byLot[w.Lots[2]], p.SowingItemId); });
        Assert.All(seedlings.Skip(2), p => { Assert.Equal(w.Plants[0].PlantId, p.MotherPlantId); Assert.Equal(byLot[w.Lots[0]], p.SowingItemId); });
        Assert.Equal(5, seedlings.Select(p => p.Tag).Distinct().Count());
        Assert.Equal(8, await w.S.Db.Lines.Where(l => l.Name == "Roma").Select(l => l.NextSeq).SingleAsync() - 1);   // 3 F1 + 5 seedlings
    }

    [Fact]
    public async Task A_founder_self_starts_a_new_line_and_a_second_sowing_joins_the_same_population()
    {
        var f = await PollinationServiceTests.NewAsync();
        var s = f.S;
        var founder = await s.FounderAsync(P);
        await s.KeepAsync(P, founder.PopulationId, founder);
        var pol = (await s.SelfAsync(P, founder.PopulationId, new[] { founder }, on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var lot = (await s.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { SeedCount = 30 }))!.LotId!.Value;

        var first = await s.Sowings.SowAsync(P, TestServices.SowRequest((lot, 5)));
        var second = await s.Sowings.SowAsync(P, TestServices.SowRequest((lot, 5)));

        var a = Assert.Single(first.Populations);
        Assert.True(a.Created);
        Assert.True(a.CreatedLine);
        Assert.Equal("S1", a.Label);
        var b = Assert.Single(second.Populations);
        Assert.Equal(a.Id, b.Id);
        Assert.False(b.Created);
        Assert.False(b.CreatedLine);
        Assert.Equal(5, b.PlantCount);
        Assert.Equal(10, await s.Db.ProjectItems.CountAsync(i => i.PopulationId == a.Id));
        Assert.Equal(10, await SownAsync(s, lot));
    }

    [Fact]
    public async Task StartNewLine_and_a_name_are_per_sowing_options()
    {
        var w = await NewAsync();
        var request = TestServices.SowRequest((w.Lots[0], 2));
        request.StartNewLine = true;
        request.NewLineName = "Roma selfs";

        var result = await w.S.Sowings.SowAsync(P, request);

        var population = Assert.Single(result.Populations);
        Assert.Equal("Roma selfs", population.LineName);
        Assert.True(population.CreatedLine);
        Assert.Equal("S1", population.Label);
    }

    [Fact]
    public async Task The_lot_history_names_the_new_line_and_label_a_sowing_created()
    {
        var w = await NewAsync();
        var request = TestServices.SowRequest((w.Lots[0], 2));
        request.StartNewLine = true;
        request.NewLineName = "Roma selfs";
        await w.S.Sowings.SowAsync(P, request);

        var page = await w.S.SeedLots.GetSowingsAsync(P, w.Lots[0], new SowingHistoryQuery());

        var group = Assert.Single(page!.Items.Single().Groups);
        Assert.Equal(("Roma selfs", "S1"), (group.LineName, group.Label));
        Assert.Equal(page.Items.Single().Populations.Single(), group.PopulationName);
    }

    [Fact]
    public async Task One_sowing_splits_into_one_population_per_line_kind_and_generation()
    {
        var w = await NewAsync();
        // S2 plants from lot 0 → keep and self one → an S2 lot, which gives S3 in the same line.
        var first = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 3)));
        var s2 = (await SeedlingsAsync(w.S, first.Id))[0];
        await w.S.KeepAsync(P, s2.PopulationId, new PlantDto { PlantId = s2.PlantId });
        var pol = (await w.S.SelfAsync(P, s2.PopulationId, new[] { new PlantDto { PlantId = s2.PlantId } }, on: new DateOnly(2026, 9, 1))).Pollinations[0];
        var s2lot = (await w.S.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { SeedCount = 40 }))!.LotId!.Value;

        // F1 self (lot 1) → S2, S2 self (s2lot) → S3, another F1 self (lot 2) → S2 again: two groups, three lots.
        var result = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[1], 2), (s2lot, 4), (w.Lots[2], 3)));

        Assert.Equal(9, result.Total);
        Assert.Equal(2, result.Populations.Count);
        var s2pop = result.Populations.Single(p => p.Label == "S2");
        var s3pop = result.Populations.Single(p => p.Label == "S3");
        Assert.Equal(5, s2pop.PlantCount);
        Assert.Equal(4, s3pop.PlantCount);
        Assert.Equal(first.Populations[0].Id, s2pop.Id);   // joined: same season, year and field
        Assert.False(s2pop.Created);
        Assert.True(s3pop.Created);
        // The two groups share the line's counter: S2 continues after the first sowing's three, S3 takes the next numbers.
        Assert.EndsWith("-S2-007", s2pop.FirstTag);   // 3 F1 plants and 3 seedlings of the first sowing came before
        Assert.EndsWith("-S2-011", s2pop.LastTag);
        Assert.EndsWith("-S3-012", s3pop.FirstTag);
        Assert.EndsWith("-S3-015", s3pop.LastTag);
        Assert.Equal(new[] { 2, 4, 3 }.Sum(), (await SeedlingsAsync(w.S, result.Id)).Count);
    }

    [Fact]
    public async Task One_sowing_across_two_lines_makes_a_population_in_each()
    {
        var w = await NewAsync();
        var c = await w.S.FounderAsync(P);
        var d = await w.S.FounderAsync(P);
        var other = await w.S.CrossAsync(P, c, d, "Cherry", count: 2);
        await w.S.KeepAsync(P, other.Plants[0].PopulationId, other.Plants.ToArray());
        var pol = (await w.S.SelfAsync(P, other.Plants[0].PopulationId, other.Plants, on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var cherryLot = (await w.S.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { SeedCount = 10 }))!.LotId!.Value;

        var result = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((cherryLot, 2), (w.Lots[0], 3)));

        Assert.Equal(new[] { "Cherry", "Roma" }, result.Populations.Select(p => p.LineName).OrderBy(n => n));
        Assert.All(result.Populations, p => Assert.Equal("S2", p.Label));
        Assert.Equal(2, result.Populations.Select(p => p.Id).Distinct().Count());
    }

    [Fact]
    public async Task Several_founder_selfs_in_one_sowing_start_one_new_line_each_and_undo_removes_them()
    {
        var (s, founders, lots) = await FounderLotsAsync(3);
        var linesBefore = await s.Db.Lines.CountAsync();
        var request = TestServices.SowRequest((lots[0], 2), (lots[1], 3), (lots[2], 1));

        var preview = await s.Sowings.PreviewAsync(P, request);
        var result = await s.Sowings.SowAsync(P, request);

        Assert.Equal(3, result.Populations.Count);
        Assert.All(result.Populations, p => { Assert.True(p.CreatedLine); Assert.True(p.Created); Assert.Equal("S1", p.Label); });
        Assert.Equal(3, result.Populations.Select(p => p.LineId).Distinct().Count());
        Assert.Equal(founders.Select(f => $"{f.Tag} selfed").OrderBy(n => n), result.Populations.Select(p => p.LineName).OrderBy(n => n));
        Assert.Equal(new[] { 2, 3, 1 }, result.Populations.Select(p => p.PlantCount));
        Assert.Equal(linesBefore + 3, await s.Db.Lines.CountAsync());
        var codes = await s.Db.Lines.Select(l => l.Code).ToListAsync();
        Assert.Equal(codes.Count, codes.Distinct(StringComparer.OrdinalIgnoreCase).Count());

        // Each seedling's parents are its own founder, and the preview said what the sowing did.
        foreach (var (founder, index) in founders.Select((f, i) => (f, i)))
        {
            var population = result.Populations.Single(p => p.LineName == $"{founder.Tag} selfed");
            var seedlings = await s.Db.ProjectItems.AsNoTracking().Where(i => i.PopulationId == population.Id).ToListAsync();
            Assert.All(seedlings, p => { Assert.Equal(founder.PlantId, p.MotherPlantId); Assert.Equal(founder.PlantId, p.FatherPlantId); });
            var group = preview.Groups.Single(g => g.LineName == population.LineName);
            Assert.True(group.StartsNewLine);
            Assert.Equal(population.FirstTag, group.FirstTag);
            Assert.Equal(population.LastTag, group.LastTag);
            Assert.Equal(new[] { lots[index] }, group.LotIds);
        }

        Assert.True(await s.Sowings.UndoAsync(P, result.Id));
        Assert.Equal(linesBefore, await s.Db.Lines.CountAsync());
        Assert.Equal(0, await s.Db.ProjectItems.CountAsync(i => i.SowingItemId != null));
    }

    [Fact]
    public async Task A_typed_line_name_fits_one_new_line_so_several_founder_selfs_with_a_name_are_refused()
    {
        var (s, _, lots) = await FounderLotsAsync(2);
        var request = TestServices.SowRequest((lots[0], 1), (lots[1], 1));
        request.NewLineName = "My line";

        var ex = await Rejects(() => s.Sowings.SowAsync(P, request), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("newLineName", ex.Field);
        Assert.Equal(0, await s.Db.Sowings.CountAsync());
        Assert.Equal(0, await SownAsync(s, lots[0]));
    }

    [Fact]
    public async Task Several_new_lines_count_against_the_line_cap_together_and_nothing_is_written()
    {
        var (s, _, lots) = await FounderLotsAsync(3);
        var lines = await s.Db.Lines.CountAsync();
        // Room for two more lines, not three.
        var capped = new TestServices(s.Db, new PedigreeOptions { MaxLinesPerProject = lines + 2 });

        await Rejects(() => capped.Sowings.SowAsync(P, TestServices.SowRequest((lots[0], 1), (lots[1], 1), (lots[2], 1))),
            PedigreeCodes.QuotaExceeded);

        Assert.Equal(lines, await s.Db.Lines.CountAsync());
        Assert.Equal(0, await s.Db.Sowings.CountAsync());
    }

    // `count` kept founders, each selfed, each with a lot of 9 counted seeds.
    private static async Task<(TestServices S, List<PlantDto> Founders, List<long> Lots)> FounderLotsAsync(int count)
    {
        var f = await PollinationServiceTests.NewAsync();
        var s = f.S;
        var founders = new List<PlantDto>();
        for (var n = 0; n < count; n++) founders.Add(await s.FounderAsync(P));
        await s.KeepAsync(P, founders[0].PopulationId, founders.ToArray());
        var pols = (await s.SelfAsync(P, founders[0].PopulationId, founders, on: new DateOnly(2026, 5, 1))).Pollinations;
        var lots = new List<long>();
        foreach (var founder in founders)
        {
            var pol = pols.Single(x => x.Mother!.PlantId == founder.PlantId);
            lots.Add((await s.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { SeedCount = 9 }))!.LotId!.Value);
        }
        return (s, founders, lots);
    }

    // ---- over-sowing and state errors ----

    [Fact]
    public async Task Sowing_more_than_is_left_says_how_many_seeds_are_left_and_writes_nothing()
    {
        var w = await NewAsync(seeds: 20);
        await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 3)));

        var ex = await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[1], 2), (w.Lots[0], 18))), PedigreeCodes.OverSown, 409);

        Assert.Equal("Only 17 seeds left.", ex.Message);
        Assert.Equal("items[1].quantity", ex.Field);
        Assert.Equal(3, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(0, await SownAsync(w.S, w.Lots[1]));
        Assert.Equal(1, await w.S.Db.Sowings.CountAsync());
    }

    [Fact]
    public async Task Sowing_exactly_the_remainder_works_and_the_lot_is_then_empty()
    {
        var w = await NewAsync(seeds: 20);
        await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 3)));
        var result = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 17)));

        Assert.Equal(0, result.Items[0].Remaining);
        Assert.Equal(20, await SownAsync(w.S, w.Lots[0]));
        var ex = await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 1))), PedigreeCodes.OverSown, 409);
        Assert.Equal("No seeds left.", ex.Message);
    }

    [Fact]
    public async Task A_lot_whose_count_is_to_come_cannot_be_sown()
    {
        var w = await NewAsync();
        var pol = (await w.S.SelfAsync(P, w.Pop, new[] { w.Plants[0] }, repeat: true, on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var later = (await w.S.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { HarvestedOn = new DateOnly(2026, 8, 1) }))!.LotId!.Value;

        await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((later, 1))), PedigreeCodes.LotNotCounted, 409);
    }

    [Fact]
    public async Task Seed_of_a_removed_parent_cannot_be_sown()
    {
        var w = await NewAsync();
        await w.S.Plants.DeleteAsync(P, w.Plants[0].PlantId, confirm: true);

        var ex = await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 1))), PedigreeCodes.ParentRemoved, 409);
        Assert.Equal("items[0].lotId", ex.Field);
        Assert.Equal(0, await SownAsync(w.S, w.Lots[0]));
    }

    [Fact]
    public async Task The_request_shape_is_checked_before_anything_is_looked_up()
    {
        var w = await NewAsync();
        var lot = w.Lots[0];
        async Task Bad(Action<SowingRequest> change, string code = PedigreeCodes.InvalidInput)
        {
            var request = TestServices.SowRequest((lot, 1));
            change(request);
            await Rejects(() => w.S.Sowings.SowAsync(P, request), code, 400);
        }

        await Bad(r => r.ClientRequestId = Guid.Empty);
        await Bad(r => r.ClientRequestId = null);
        await Bad(r => r.Items = new List<SowingItemRequest>());
        await Bad(r => r.Items = null!);
        await Bad(r => r.Items[0].Quantity = 0);
        await Bad(r => r.Items[0].Quantity = -5);
        await Bad(r => r.Items[0].Quantity = int.MaxValue);
        await Bad(r => r.Items[0].Quantity = null);
        await Bad(r => r.Items[0].LotId = null);
        await Bad(r => r.Items.Add(new SowingItemRequest { LotId = lot, Quantity = 1 }));                        // the same lot twice
        await Bad(r => r.Items = new List<SowingItemRequest> { new() { LotId = w.Lots[0], Quantity = 600 }, new() { LotId = w.Lots[1], Quantity = 401 } });   // 1001
        await Bad(r => r.Items = new List<SowingItemRequest> { new() { LotId = w.Lots[0], Quantity = 1000 }, new() { LotId = w.Lots[1], Quantity = 1000 }, new() { LotId = w.Lots[2], Quantity = 1000 } });
        await Bad(r => r.Season = null);
        await Bad(r => r.Season = "Monsoon");
        await Bad(r => r.Year = 1800);
        await Bad(r => r.SownOn = new DateOnly(1800, 1, 1));
        await Bad(r => r.SownOn = DateOnly.FromDateTime(DateTime.UtcNow).AddDays(30), PedigreeCodes.FutureDate);
        await Bad(r => r.NewLineName = "bad\u202Ename", PedigreeCodes.InvalidLineName);
        await Bad(r => r.Items = Enumerable.Range(1, 51).Select(n => new SowingItemRequest { LotId = n, Quantity = 1 }).ToList(), PedigreeCodes.QuotaExceeded);
        Assert.Equal(0, await w.S.Db.Sowings.CountAsync());
    }

    [Fact]
    public async Task Exactly_1000_in_one_sowing_is_allowed_and_1001_is_not()
    {
        var w = await NewAsync(seeds: 2000);
        var ok = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 1000)));
        Assert.Equal(1000, ok.Total);
        await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 1001))), PedigreeCodes.InvalidInput, 400);
    }

    [Fact]
    public async Task Unknown_lots_fields_and_lines_are_refused_with_the_project_scoped_codes()
    {
        var w = await NewAsync();
        await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((999_999, 1))), PedigreeCodes.LotNotFound, 400);

        var field = TestServices.SowRequest((w.Lots[0], 1));
        field.FieldId = 999_999;
        await Rejects(() => w.S.Sowings.SowAsync(P, field), PedigreeCodes.FieldNotFound, 400);

        var line = TestServices.SowRequest((w.Lots[0], 1));
        line.LineId = 999_999;
        await Rejects(() => w.S.Sowings.SowAsync(P, line), PedigreeCodes.LineNotFound, 400);
        Assert.Equal(0, await w.S.Db.Sowings.CountAsync());
    }

    [Fact]
    public async Task The_plant_cap_is_checked_for_the_whole_plan_and_nothing_is_written()
    {
        var w = await NewAsync(options: new PedigreeOptions { MaxPlantsPerProject = 11 });   // 2 founders + 3 F1 + 6 room
        await Rejects(() => w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 4), (w.Lots[1], 3))), PedigreeCodes.QuotaExceeded, 400);

        Assert.Equal(5, await w.S.Db.ProjectItems.CountAsync());
        Assert.Equal(0, await w.S.Db.Sowings.CountAsync());
        Assert.Equal(0, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(0, await w.S.Db.Populations.CountAsync(p => p.Kind == 'S'));
        await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 6)));   // exactly up to the cap
    }

    [Fact]
    public async Task The_population_cap_counts_every_new_population_of_the_plan()
    {
        var w = await NewAsync(options: new PedigreeOptions { MaxPopulationsPerLine = 2 });   // Roma has F1; room for one more
        var first = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 1)));
        var other = TestServices.SowRequest((w.Lots[1], 1));
        other.Season = "Autumn";     // a new season is a new population
        await Rejects(() => w.S.Sowings.SowAsync(P, other), PedigreeCodes.QuotaExceeded, 400);
        Assert.Equal(1, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(0, await SownAsync(w.S, w.Lots[1]));
        Assert.Single(first.Populations);
    }

    // ---- preview ----

    [Fact]
    public async Task The_preview_writes_nothing_and_names_what_the_sowing_then_does()
    {
        var w = await NewAsync();
        var request = TestServices.SowRequest((w.Lots[0], 3), (w.Lots[1], 2));
        var before = (await w.S.Db.ProjectItems.CountAsync(), await w.S.Db.Lines.Select(l => l.NextSeq).SumAsync());

        var preview = await w.S.Sowings.PreviewAsync(P, request);

        Assert.Equal(before, (await w.S.Db.ProjectItems.CountAsync(), await w.S.Db.Lines.Select(l => l.NextSeq).SumAsync()));
        Assert.Equal(0, await w.S.Db.Sowings.CountAsync());
        Assert.Equal(0, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(5, preview.Total);
        var group = Assert.Single(preview.Groups);
        Assert.Equal("creates", group.Action);
        Assert.Equal("S2", group.Label);
        Assert.Equal(5, group.PlantCount);
        Assert.Equal(new[] { 17, 18 }, preview.Items.Select(i => i.RemainingAfter));

        var real = await w.S.Sowings.SowAsync(P, request);
        Assert.Equal(group.FirstTag, real.Populations[0].FirstTag);
        Assert.Equal(group.LastTag, real.Populations[0].LastTag);
        Assert.Equal("joins", (await w.S.Sowings.PreviewAsync(P, TestServices.SowRequest((w.Lots[2], 1)))).Groups[0].Action);
    }

    [Fact]
    public async Task The_preview_refuses_what_the_sowing_refuses()
    {
        var w = await NewAsync();
        await Rejects(() => w.S.Sowings.PreviewAsync(P, TestServices.SowRequest((w.Lots[0], 21))), PedigreeCodes.OverSown, 409);
        await Rejects(() => w.S.Sowings.PreviewAsync(P, TestServices.SowRequest((424_242, 1))), PedigreeCodes.LotNotFound, 400);
    }

    // ---- replay ----

    [Fact]
    public async Task A_retry_with_the_same_request_id_answers_with_the_first_result_even_when_it_would_now_be_over_sown()
    {
        var w = await NewAsync(seeds: 5);
        var request = TestServices.SowRequest((w.Lots[0], 5));
        var first = await w.S.Sowings.SowAsync(P, request);

        var again = await w.S.Sowings.SowAsync(P, request);   // the lot is empty now: replay is checked before any state rule

        Assert.True(again.Replayed);
        Assert.Equal(first.Id, again.Id);
        Assert.Equal(first.Populations[0].FirstTag, again.Populations[0].FirstTag);
        Assert.Equal(1, await w.S.Db.Sowings.CountAsync());
        Assert.Equal(5, await w.S.Db.ProjectItems.CountAsync(i => i.SowingItemId != null));
        Assert.Equal(5, await SownAsync(w.S, w.Lots[0]));
    }

    [Fact]
    public async Task A_retry_that_changes_the_payload_is_a_batch_mismatch()
    {
        var w = await NewAsync();
        var request = TestServices.SowRequest((w.Lots[0], 3));
        await w.S.Sowings.SowAsync(P, request);

        var other = TestServices.SowRequest((w.Lots[0], 4));
        other.ClientRequestId = request.ClientRequestId;
        await Rejects(() => w.S.Sowings.SowAsync(P, other), PedigreeCodes.BatchMismatch, 409);

        var lots = TestServices.SowRequest((w.Lots[1], 3));
        lots.ClientRequestId = request.ClientRequestId;
        await Rejects(() => w.S.Sowings.SowAsync(P, lots), PedigreeCodes.BatchMismatch, 409);

        var season = TestServices.SowRequest((w.Lots[0], 3));
        season.ClientRequestId = request.ClientRequestId;
        season.Season = "Autumn";
        await Rejects(() => w.S.Sowings.SowAsync(P, season), PedigreeCodes.BatchMismatch, 409);

        var day = TestServices.SowRequest((w.Lots[0], 3));
        day.ClientRequestId = request.ClientRequestId;
        day.SownOn = new DateOnly(2026, 1, 2);
        await Rejects(() => w.S.Sowings.SowAsync(P, day), PedigreeCodes.BatchMismatch, 409);

        // The line options and the field count too, though the sowing does not store them.
        foreach (var change in new Action<SowingRequest>[]
        {
            r => r.FieldId = 999,
            r => r.LineId = 12345,
            r => r.StartNewLine = true,
            r => { r.StartNewLine = true; r.NewLineName = "Other line"; },
        })
        {
            var changed = TestServices.SowRequest((w.Lots[0], 3));
            changed.ClientRequestId = request.ClientRequestId;
            change(changed);
            await Rejects(() => w.S.Sowings.SowAsync(P, changed), PedigreeCodes.BatchMismatch, 409);
        }
        Assert.Equal(3, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(1, await w.S.Db.Sowings.CountAsync());
    }

    [Fact]
    public async Task A_retry_of_a_sowing_that_started_a_named_line_replays()
    {
        var w = await NewAsync();
        var request = TestServices.SowRequest((w.Lots[0], 2));
        request.StartNewLine = true;
        request.NewLineName = "Roma selfs";
        var first = await w.S.Sowings.SowAsync(P, request);

        var again = await w.S.Sowings.SowAsync(P, request);

        Assert.True(again.Replayed);
        Assert.Equal(first.Id, again.Id);
    }

    [Fact]
    public async Task The_same_request_id_works_independently_in_two_projects()
    {
        var w = await NewAsync();
        var id = Guid.NewGuid();
        var a = TestServices.SowRequest((w.Lots[0], 1));
        a.ClientRequestId = id;
        await w.S.Sowings.SowAsync(P, a);

        var w2 = await NewAsync();
        var b = TestServices.SowRequest((w2.Lots[0], 1));
        b.ClientRequestId = id;
        Assert.False((await w2.S.Sowings.SowAsync(P, b)).Replayed);
    }

    // ---- read ----

    [Fact]
    public async Task A_sowing_is_read_by_id_in_its_own_project_only_and_never_lists_plants()
    {
        var w = await NewAsync();
        var made = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 2)));

        var read = await w.S.Sowings.GetAsync(P, made.Id);
        Assert.Equal(made.Id, read!.Id);
        Assert.False(read.Replayed);
        Assert.Equal(2, read.Total);
        Assert.Null(await w.S.Sowings.GetAsync("another-project", made.Id));
        Assert.Null(await w.S.Sowings.GetAsync(P, made.Id + 1000));
        Assert.DoesNotContain(typeof(SowingDto).GetProperties(), p => p.Name.Contains("Plant", StringComparison.Ordinal) && p.PropertyType != typeof(int));
    }

    [Fact]
    public async Task A_lots_sowing_history_is_newest_first_and_paged()
    {
        var w = await NewAsync(seeds: 50);
        for (var i = 1; i <= 3; i++) await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], i)));
        await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[1], 9)));

        var page = await w.S.SeedLots.GetSowingsAsync(P, w.Lots[0], new SowingHistoryQuery { PageSize = 2 });

        Assert.Equal(3, page!.TotalCount);
        Assert.Equal(new[] { 3, 2 }, page.Items.Select(i => i.Quantity));
        Assert.Equal("Spring 2027 · No field yet", page.Items[0].Populations.Single());
        // Where the seedlings went: the same population, with its line and generation label.
        var group = Assert.Single(page.Items[0].Groups);
        Assert.Equal(page.Items[0].Populations.Single(), group.PopulationName);
        Assert.Equal("Roma", group.LineName);
        Assert.Equal("S2", group.Label);
        Assert.Equal(1, (await w.S.SeedLots.GetSowingsAsync(P, w.Lots[0], new SowingHistoryQuery { Page = 2, PageSize = 2 }))!.Items.Count);
        Assert.Null(await w.S.SeedLots.GetSowingsAsync(P, 999_999, new SowingHistoryQuery()));
        Assert.Null(await w.S.SeedLots.GetSowingsAsync("another-project", w.Lots[0], new SowingHistoryQuery()));
    }

    // ---- undo ----

    [Fact]
    public async Task Undo_deletes_the_seedlings_returns_the_seed_and_removes_what_the_sowing_created()
    {
        var w = await NewAsync();
        var made = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 4), (w.Lots[1], 2)));
        var populationId = made.Populations[0].Id;
        var plantsBefore = await w.S.Db.ProjectItems.CountAsync() - 6;
        var counter = await w.S.Db.Lines.Where(l => l.Name == "Roma").Select(l => l.NextSeq).SingleAsync();

        Assert.True(await w.S.Sowings.UndoAsync(P, made.Id));

        w.S.Db.ChangeTracker.Clear();
        Assert.Equal(plantsBefore, await w.S.Db.ProjectItems.CountAsync());
        Assert.Equal(0, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(0, await SownAsync(w.S, w.Lots[1]));
        Assert.False(await w.S.Db.Populations.AnyAsync(p => p.Id == populationId));
        Assert.Equal(0, await w.S.Db.Sowings.CountAsync());
        Assert.Equal(0, await w.S.Db.SowingItems.CountAsync());
        Assert.Equal(0, await w.S.Db.SowingPopulations.CountAsync());
        // The counter is not rolled back: the next sowing leaves a gap in the tag numbers.
        Assert.Equal(counter, await w.S.Db.Lines.Where(l => l.Name == "Roma").Select(l => l.NextSeq).SingleAsync());
        Assert.False(await w.S.Sowings.UndoAsync(P, made.Id));
        // The lot can be deleted again.
        Assert.True(await w.S.SeedLots.DeleteAsync(P, w.Lots[0]));
    }

    [Fact]
    public async Task Undo_keeps_a_population_it_only_joined_and_deletes_a_line_it_created()
    {
        var f = await PollinationServiceTests.NewAsync();
        var s = f.S;
        var founder = await s.FounderAsync(P);
        await s.KeepAsync(P, founder.PopulationId, founder);
        var pol = (await s.SelfAsync(P, founder.PopulationId, new[] { founder }, on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var lot = (await s.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { SeedCount = 30 }))!.LotId!.Value;
        var first = await s.Sowings.SowAsync(P, TestServices.SowRequest((lot, 5)));
        var second = await s.Sowings.SowAsync(P, TestServices.SowRequest((lot, 5)));
        var lineId = first.Populations[0].LineId;

        Assert.True(await s.Sowings.UndoAsync(P, second.Id));   // joined only: nothing to delete, the first sowing's plants stay
        Assert.True(await s.Db.Populations.AnyAsync(p => p.Id == first.Populations[0].Id));
        Assert.Equal(5, await s.Db.ProjectItems.CountAsync(i => i.PopulationId == first.Populations[0].Id));

        Assert.True(await s.Sowings.UndoAsync(P, first.Id));    // created the population and the line, both now empty
        s.Db.ChangeTracker.Clear();
        Assert.False(await s.Db.Lines.AnyAsync(l => l.Id == lineId));
        Assert.False(await s.Db.Populations.AnyAsync(p => p.Id == first.Populations[0].Id));
        Assert.Equal(0, await SownAsync(s, lot));
    }

    [Fact]
    public async Task Undo_keeps_a_created_population_that_a_later_sowing_still_uses()
    {
        var w = await NewAsync();
        var first = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 2)));
        var second = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[1], 2)));

        Assert.True(await w.S.Sowings.UndoAsync(P, first.Id));

        Assert.True(await w.S.Db.Populations.AnyAsync(p => p.Id == first.Populations[0].Id));
        Assert.Equal(2, await w.S.Db.ProjectItems.CountAsync(i => i.PopulationId == first.Populations[0].Id));
        Assert.True(await w.S.Sowings.UndoAsync(P, second.Id));
    }

    [Fact]
    public async Task Seedlings_deleted_by_hand_do_not_block_undo_and_all_the_seed_comes_back()
    {
        var w = await NewAsync();
        var made = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 5)));
        var seedlings = await SeedlingsAsync(w.S, made.Id);
        await w.S.Plants.DeleteAsync(P, seedlings[0].PlantId, confirm: false);
        await w.S.Plants.DeleteAsync(P, seedlings[1].PlantId, confirm: false);

        Assert.Equal(3, (await w.S.Sowings.GetAsync(P, made.Id))!.Populations[0].PlantCount);
        Assert.True((await w.S.Sowings.GetAsync(P, made.Id))!.CanUndo);
        Assert.True(await w.S.Sowings.UndoAsync(P, made.Id));

        Assert.Equal(0, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(0, await w.S.Db.ProjectItems.CountAsync(i => i.SowingItemId != null));
    }

    public static IEnumerable<object[]> Blockers() => new[]
    {
        new object[] { "observation", "1 seedling already has observations." },
        new object[] { "decision", "1 seedling already has a selection decision." },
        new object[] { "photo", "1 seedling already has photos." },
        new object[] { "child", "1 seedling already has children." },
        new object[] { "pollination", "1 seedling is already used in a pollination." },
        new object[] { "edit", "1 seedling was edited." },
    };

    [Theory]
    [MemberData(nameof(Blockers))]
    public async Task Undo_is_blocked_by_each_kind_of_data_alone_and_changes_nothing(string blocker, string reason)
    {
        var w = await NewAsync();
        var made = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 3)));
        var seedlings = await SeedlingsAsync(w.S, made.Id);
        var target = seedlings[1];
        var dto = new PlantDto { PlantId = target.PlantId };
        switch (blocker)
        {
            case "observation":
                await w.S.ScoreAsync(P, new[] { dto }, await w.S.AddTraitAsync(P, "Height", TraitTypes.Number), 12.5);
                break;
            case "decision":
                await w.S.KeepAsync(P, target.PopulationId, dto);
                break;
            case "photo":
                w.S.Db.PlantPhotos.Add(new PlantPhoto
                {
                    ProjectId = P, PhotoId = Guid.NewGuid(), PlantId = target.PlantId, TakenOn = new DateOnly(2027, 5, 1),
                    ObjectKey = "plant-photos/u/p/a.jpg", ThumbKey = "plant-photos/u/p/a-t.jpg", Width = 10, Height = 10, Bytes = 100,
                });
                await w.S.Db.SaveChangesAsync();
                break;
            case "child":
                await w.S.Plants.CreateAsync(P, new CreatePlantsRequest
                {
                    MotherPlantId = target.PlantId, FatherPlantId = target.PlantId, Season = "Summer", Year = 2028,
                });
                break;
            case "pollination":
                w.S.Db.Pollinations.Add(new Pollination
                {
                    ProjectId = P, MotherPlantId = target.PlantId, FatherPlantId = target.PlantId, IsSelf = true, PollinatedOn = new DateOnly(2027, 5, 1),
                });
                await w.S.Db.SaveChangesAsync();
                break;
            case "edit":
                (await w.S.Db.ProjectItems.SingleAsync(i => i.PlantId == target.PlantId)).RowVersion = 2;
                await w.S.Db.SaveChangesAsync();
                break;
        }
        w.S.Db.ChangeTracker.Clear();
        var plantsBefore = await w.S.Db.ProjectItems.CountAsync();

        var read = await w.S.Sowings.GetAsync(P, made.Id);
        Assert.False(read!.CanUndo);
        Assert.Equal(reason, read.UndoBlockedReason);
        var ex = await Rejects(() => w.S.Sowings.UndoAsync(P, made.Id), PedigreeCodes.UndoBlocked, 409);
        Assert.Contains(reason, ex.Message);

        w.S.Db.ChangeTracker.Clear();
        Assert.Equal(plantsBefore, await w.S.Db.ProjectItems.CountAsync());
        Assert.Equal(3, await SownAsync(w.S, w.Lots[0]));
        Assert.Equal(1, await w.S.Db.Sowings.CountAsync());
    }

    [Fact]
    public async Task Undo_of_an_unknown_or_another_projects_sowing_is_not_found()
    {
        var w = await NewAsync();
        var made = await w.S.Sowings.SowAsync(P, TestServices.SowRequest((w.Lots[0], 3)));
        Assert.False(await w.S.Sowings.UndoAsync(P, made.Id + 1000));
        Assert.False(await w.S.Sowings.UndoAsync("another-project", made.Id));
        Assert.Equal(3, await SownAsync(w.S, w.Lots[0]));
    }

    // ---- the line and population deletes, the lot delete ----

    [Fact]
    public async Task A_line_or_population_that_a_sowing_used_cannot_be_deleted_until_it_is_undone()
    {
        var f = await PollinationServiceTests.NewAsync();
        var s = f.S;
        var founder = await s.FounderAsync(P);
        await s.KeepAsync(P, founder.PopulationId, founder);
        var pol = (await s.SelfAsync(P, founder.PopulationId, new[] { founder }, on: new DateOnly(2026, 5, 1))).Pollinations[0];
        var lot = (await s.Pollinations.AddLotAsync(P, pol.Id, new SeedLotRequest { SeedCount = 30 }))!.LotId!.Value;
        var made = await s.Sowings.SowAsync(P, TestServices.SowRequest((lot, 2)));
        foreach (var plant in await SeedlingsAsync(s, made.Id)) await s.Plants.DeleteAsync(P, plant.PlantId, confirm: false);   // empty by hand, the record stays

        var population = made.Populations[0];
        await Rejects(() => s.Lines.DeletePopulationAsync(P, population.Id), PedigreeCodes.HasSowings, 409);
        await Rejects(() => s.Lines.DeleteLineAsync(P, population.LineId), PedigreeCodes.HasSowings, 409);
        await Rejects(() => s.SeedLots.DeleteAsync(P, lot), PedigreeCodes.HasSowings, 409);

        Assert.True(await s.Sowings.UndoAsync(P, made.Id));
        Assert.True(await s.SeedLots.DeleteAsync(P, lot));
    }

    // ---- the invariant ----

    [Fact]
    public async Task Sown_count_always_equals_the_sum_of_the_sowing_items_over_random_sowings_and_undos()
    {
        var w = await NewAsync(plants: 4, seeds: 60);
        var random = new Random(20261204);
        var open = new List<long>();

        for (var step = 0; step < 60; step++)
        {
            if (open.Count > 0 && random.Next(3) == 0)
            {
                var pick = open[random.Next(open.Count)];
                open.Remove(pick);
                Assert.True(await w.S.Sowings.UndoAsync(P, pick));
            }
            else
            {
                var chosen = w.Lots.OrderBy(_ => random.Next()).Take(random.Next(1, 4)).ToList();
                var request = TestServices.SowRequest(chosen.Select(l => (l, random.Next(1, 25))).ToArray());
                try
                {
                    open.Add((await w.S.Sowings.SowAsync(P, request)).Id);
                }
                catch (PedigreeException ex) when (ex.Code == PedigreeCodes.OverSown)
                {
                }
            }

            w.S.Db.ChangeTracker.Clear();
            foreach (var lot in w.Lots)
            {
                var sum = await w.S.Db.SowingItems.Where(i => i.LotId == lot).SumAsync(i => (int?)i.Quantity) ?? 0;
                Assert.Equal(sum, await SownAsync(w.S, lot));
            }
            Assert.Equal(await w.S.Db.SowingItems.SumAsync(i => (int?)i.Quantity) ?? 0, await w.S.Db.ProjectItems.CountAsync(i => i.SowingItemId != null));
        }
    }
}
