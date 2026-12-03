using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Selection;

namespace SeedsBank.Server.Tests.Services;

// Ranking, decisions, bulk and the kept read, on the in-memory database.
public class SelectionServiceTests
{
    private sealed class Setup
    {
        public TestServices S = null!;
        public string P = "p1";
        public int Pop;
        public List<PlantDto> Plants = null!;      // the F1 population, tags in order
        public TraitDefinition Weight = null!;     // number, higher, weight 3
        public TraitDefinition Flavour = null!;    // scale 1..5, higher, weight 1
    }

    private static readonly RankingQuery Default = new(1, 50, null, null, null);

    private static async Task<Setup> NewAsync(int plants = 4)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.CrossAsync(p, a, b, "Roma", count: Math.Min(plants, 500));
        var all = f1.Plants.ToList();
        while (all.Count < plants)
        {
            // More than 500 plants: add them to the same population.
            all.AddRange((await s.Plants.CreateAsync(p, new CreatePlantsRequest
            {
                MotherPlantId = a.PlantId, FatherPlantId = b.PlantId, LineId = f1.Plants[0].LineId,
                PopulationId = f1.Plants[0].PopulationId, Count = Math.Min(500, plants - all.Count),
            })).Plants);
        }
        var setup = new Setup { S = s, P = p, Plants = all, Pop = f1.Plants[0].PopulationId };
        setup.Weight = await s.AddTraitAsync(p, "Weight", TraitTypes.Number);
        setup.Flavour = await s.AddTraitAsync(p, "Flavour", TraitTypes.Scale, "1", "2", "3", "4", "5");
        await SetDirectionAsync(setup, setup.Weight, "higher");
        await SetDirectionAsync(setup, setup.Flavour, "higher");
        await s.Traits.SetTargetAsync(p, setup.Weight.Id, new TraitTargetRequest { Weight = 3 });
        await s.Traits.SetTargetAsync(p, setup.Flavour.Id, new TraitTargetRequest { Weight = 1 });
        return setup;
    }

    private static async Task SetDirectionAsync(Setup x, TraitDefinition trait, string direction)
    {
        var dto = await x.S.Traits.GetTraitAsync(x.P, trait.Id);
        await x.S.Traits.UpdateAsync(x.P, trait.Id, new UpdateTraitRequest
        {
            Name = dto!.Name, Unit = dto.Unit, Min = dto.Min, Max = dto.Max, Direction = direction,
            Options = dto.Options.Select(o => new TraitOptionRequest { Id = o.Id, Label = o.Label }).ToList(),
        });
    }

    private static Task<RankingDto?> Rank(Setup x, RankingQuery? q = null) => x.S.Selection.GetRankingAsync(x.P, x.Pop, q ?? Default);

    private static SetDecisionRequest Keep(string? note = null) => new() { Decision = "keep", Note = note };

    // ---- ranking ----

    [Fact]
    public async Task A_population_with_no_values_ranks_in_tag_order_with_no_scores()
    {
        var x = await NewAsync();

        var r = (await Rank(x))!;

        Assert.Equal(4, r.PlantCount);
        Assert.Equal(4, r.RankedCount);
        Assert.Equal(0, r.CutCount);
        Assert.Equal(x.Plants.Select(p => p.Tag).OrderBy(t => t, StringComparer.Ordinal), r.Items.Items.Select(i => i.Tag));
        Assert.All(r.Items.Items, i => { Assert.Null(i.Score); Assert.True(i.Incomplete); });
        Assert.Equal(4, r.DecisionCounts.Undecided);
    }

    [Fact]
    public async Task Ranking_uses_the_latest_confirmed_value_by_day_then_creation()
    {
        var x = await NewAsync(3);
        var (a, b, c) = (x.Plants[0], x.Plants[1], x.Plants[2]);
        // a: old 100, newer day 1 -> 1 ; b: 50 ; c: 10 then a later-created row for the same day with 90.
        await x.S.ScoreAsync(x.P, new[] { a }, x.Weight, 100, new DateOnly(2026, 5, 1));
        await x.S.ScoreAsync(x.P, new[] { a }, x.Weight, 1, new DateOnly(2026, 6, 1));
        await x.S.ScoreAsync(x.P, new[] { b }, x.Weight, 50, new DateOnly(2026, 6, 1));
        await x.S.ScoreAsync(x.P, new[] { c }, x.Weight, 10, new DateOnly(2026, 6, 1));
        await x.S.ScoreAsync(x.P, new[] { c }, x.Weight, 90, new DateOnly(2026, 6, 1));

        var r = (await Rank(x))!;

        Assert.Equal(new[] { c.PlantId, b.PlantId, a.PlantId }, r.Items.Items.Select(i => i.PlantId));
        Assert.Equal(100m, r.Items.Items[0].Score);
        Assert.Equal(0m, r.Items.Items[2].Score);
    }

    [Fact]
    public async Task An_unconfirmed_newer_row_is_ignored_and_does_not_hide_the_older_confirmed_one()
    {
        var x = await NewAsync(2);
        var (a, b) = (x.Plants[0], x.Plants[1]);
        await x.S.ScoreAsync(x.P, new[] { a }, x.Weight, 10, new DateOnly(2026, 5, 1));
        await x.S.ScoreAsync(x.P, new[] { b }, x.Weight, 20, new DateOnly(2026, 5, 1));
        x.S.Db.PlantObservations.Add(new PlantObservation
        {
            ProjectId = x.P, PlantId = a.PlantId, TraitId = x.Weight.Id, NumericValue = 999,
            ObservedOn = new DateOnly(2026, 7, 1), Source = ObservationSources.Typed, Confirmed = false, CreatedAt = DateTime.UtcNow,
        });
        await x.S.Db.SaveChangesAsync();

        var r = (await Rank(x))!;

        Assert.Equal(b.PlantId, r.Items.Items[0].PlantId);
        Assert.Equal(0m, r.Items.Items.Single(i => i.PlantId == a.PlantId).Score);
    }

    [Fact]
    public async Task Cuts_move_plants_to_the_cut_list_with_reasons_and_out_of_the_ranking()
    {
        var x = await NewAsync(3);
        var (a, b, c) = (x.Plants[0], x.Plants[1], x.Plants[2]);
        await x.S.ScoreAsync(x.P, new[] { a }, x.Weight, 5);
        await x.S.ScoreAsync(x.P, new[] { b }, x.Weight, 50);
        await x.S.ScoreAsync(x.P, new[] { c }, x.Weight, 80);
        await x.S.Traits.SetTargetAsync(x.P, x.Weight.Id, new TraitTargetRequest { Weight = 3, CutMin = 10 });

        var ranked = (await Rank(x))!;
        var cut = (await Rank(x, Default with { List = "cut" }))!;

        Assert.Equal(2, ranked.RankedCount);
        Assert.Equal(1, ranked.CutCount);
        Assert.DoesNotContain(ranked.Items.Items, i => i.PlantId == a.PlantId);
        var item = Assert.Single(cut.Items.Items);
        Assert.Equal(a.PlantId, item.PlantId);
        Assert.Null(item.Rank);
        Assert.Equal("below_min", item.CutReasons.Single().Rule);
    }

    [Fact]
    public async Task Archived_traits_and_text_traits_take_no_part()
    {
        var x = await NewAsync(2);
        await x.S.ScoreAsync(x.P, new[] { x.Plants[0] }, x.Weight, 1);
        await x.S.ScoreAsync(x.P, new[] { x.Plants[1] }, x.Weight, 2);
        var dto = await x.S.Traits.GetTraitAsync(x.P, x.Weight.Id);
        await x.S.Traits.UpdateAsync(x.P, x.Weight.Id, new UpdateTraitRequest { Name = dto!.Name, Direction = "higher", Archived = true });

        var r = (await Rank(x))!;

        Assert.DoesNotContain(r.Traits, t => t.TraitId == x.Weight.Id);
        Assert.All(r.Items.Items, i => Assert.DoesNotContain(i.Contributions, c => c.TraitId == x.Weight.Id));
    }

    [Fact]
    public async Task Paging_filtering_and_sorting_work_on_the_ranked_list()
    {
        var x = await NewAsync(5);
        for (var i = 0; i < 5; i++) await x.S.ScoreAsync(x.P, new[] { x.Plants[i] }, x.Weight, (i + 1) * 10);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[4].PlantId, Keep());
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[3].PlantId, new SetDecisionRequest { Decision = "discard" });

        var page2 = (await Rank(x, new RankingQuery(2, 2, null, null, null)))!;
        Assert.Equal(5, page2.Items.TotalCount);
        Assert.Equal(2, page2.Items.Items.Count);
        Assert.Equal(new int?[] { 3, 4 }, page2.Items.Items.Select(i => i.Rank));

        var kept = (await Rank(x, Default with { Decision = "keep" }))!;
        Assert.Equal(x.Plants[4].PlantId, Assert.Single(kept.Items.Items).PlantId);
        Assert.Equal(1, kept.DecisionCounts.Keep);   // counts ignore the filter
        Assert.Equal(1, kept.DecisionCounts.Discard);
        Assert.Equal(3, kept.DecisionCounts.Undecided);

        Assert.Equal(0, kept.DecisionCounts.ToReview);
        var undecided = (await Rank(x, Default with { Decision = "undecided" }))!;
        Assert.Equal(3, undecided.Items.TotalCount);

        var byTag = (await Rank(x, Default with { Sort = "tag" }))!;
        Assert.Equal(x.Plants.Select(p => p.Tag).OrderBy(t => t, StringComparer.Ordinal), byTag.Items.Items.Select(i => i.Tag));
    }

    [Fact]
    public async Task Bad_filters_are_400_invalid_input_and_page_size_is_capped()
    {
        var x = await NewAsync(2);

        var ex = await TestServices.Rejects(() => Rank(x, Default with { List = "everything" }), "invalid_input", 400);
        Assert.Equal("list", ex.Field);
        await TestServices.Rejects(() => Rank(x, Default with { Decision = "yes" }), "invalid_input", 400);
        await TestServices.Rejects(() => Rank(x, Default with { Sort = "score" }), "invalid_input", 400);

        var big = (await Rank(x, new RankingQuery(0, 100_000, null, null, null)))!;
        Assert.Equal(500, big.Items.PageSize);
        Assert.Equal(1, big.Items.Page);
    }

    [Fact]
    public async Task An_unknown_or_foreign_population_is_null()
    {
        var x = await NewAsync(2);
        await x.S.ProjectAsync("u2", "p2");

        Assert.Null(await x.S.Selection.GetRankingAsync(x.P, 987654, Default));
        Assert.Null(await x.S.Selection.GetRankingAsync("p2", x.Pop, Default));
        Assert.Null(await x.S.Selection.GetKeptPageAsync("p2", x.Pop, 1, 10));
    }

    // ---- the "new data" flag ----

    [Fact]
    public async Task Ranking_changed_turns_on_after_a_new_observation_and_clears_after_a_re_put()
    {
        var x = await NewAsync(2);
        var a = x.Plants[0];
        await x.S.ScoreAsync(x.P, new[] { a }, x.Weight, 1);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());

        Assert.False(Flag(await Rank(x), a));

        await Task.Delay(5);
        await x.S.ScoreAsync(x.P, new[] { x.Plants[1] }, x.Weight, 2);   // another plant of the population
        Assert.True(Flag(await Rank(x), a));

        await Task.Delay(5);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());   // "still right"
        Assert.False(Flag(await Rank(x), a));
    }

    [Fact]
    public async Task Ranking_changed_turns_on_for_a_target_change_and_a_new_plant_but_not_for_an_unrelated_trait()
    {
        var x = await NewAsync(2);
        var a = x.Plants[0];
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());
        var unrelated = await x.S.AddTraitAsync(x.P, "Spare", TraitTypes.Number);

        await Task.Delay(5);
        await x.S.ScoreAsync(x.P, new[] { a }, unrelated, 4);    // not a scored or cut trait
        Assert.False(Flag(await Rank(x), a));

        await Task.Delay(5);
        await x.S.Traits.SetTargetAsync(x.P, x.Weight.Id, new TraitTargetRequest { Weight = 4 });
        Assert.True(Flag(await Rank(x), a));

        await Task.Delay(5);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());
        Assert.False(Flag(await Rank(x), a));

        await Task.Delay(5);
        var founders = await x.S.Db.ProjectItems.Where(i => i.ProjectId == x.P && i.PopulationId != x.Pop).OrderBy(i => i.Tag).ToListAsync();
        var joined = await x.S.Plants.CreateAsync(x.P, new CreatePlantsRequest
        {
            MotherPlantId = founders[0].PlantId, FatherPlantId = founders[1].PlantId, LineId = x.Plants[0].LineId,
            PopulationId = x.Pop, Count = 1,
        });
        Assert.Equal(x.Pop, joined.Plants[0].PopulationId);
        Assert.True(Flag(await Rank(x), a));
    }

    [Fact]
    public async Task Unconfirmed_observations_do_not_turn_the_flag_on()
    {
        var x = await NewAsync(2);
        var a = x.Plants[0];
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());
        await Task.Delay(5);
        x.S.Db.PlantObservations.Add(new PlantObservation
        {
            ProjectId = x.P, PlantId = a.PlantId, TraitId = x.Weight.Id, NumericValue = 5,
            ObservedOn = new DateOnly(2026, 6, 1), Source = ObservationSources.Typed, Confirmed = false, CreatedAt = DateTime.UtcNow,
        });
        await x.S.Db.SaveChangesAsync();

        Assert.False(Flag(await Rank(x), a));
    }

    [Fact]
    public async Task A_target_change_on_a_text_trait_does_not_flag_but_one_on_an_unused_trait_does()
    {
        var x = await NewAsync(2);
        var a = x.Plants[0];
        var text = await x.S.AddTraitAsync(x.P, "Remarks", TraitTypes.Text);
        var unused = await x.S.AddTraitAsync(x.P, "Spare", TraitTypes.Number);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());

        await Task.Delay(5);
        await x.S.Traits.SetTargetAsync(x.P, text.Id, new TraitTargetRequest { Weight = 0 });
        Assert.False(Flag(await Rank(x), a));

        await Task.Delay(5);
        await x.S.Traits.SetTargetAsync(x.P, unused.Id, new TraitTargetRequest { Weight = 0 });
        Assert.True(Flag(await Rank(x), a));
    }

    [Fact]
    public async Task Zeroing_a_scored_traits_weight_with_no_cut_flags_the_decision()
    {
        var x = await NewAsync(2);
        var a = x.Plants[0];
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());
        Assert.False(Flag(await Rank(x), a));

        await Task.Delay(5);
        await x.S.Traits.SetTargetAsync(x.P, x.Weight.Id, new TraitTargetRequest { Weight = 0 });

        var r = (await Rank(x))!;
        Assert.DoesNotContain(r.Traits, t => t.TraitId == x.Weight.Id);   // it dropped out of the ranking
        Assert.True(Flag(r, a));
    }

    [Fact]
    public async Task Flipping_a_traits_direction_flags_the_decision_but_re_saving_it_unchanged_does_not()
    {
        var x = await NewAsync(2);
        var a = x.Plants[0];
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, a.PlantId, Keep());

        await Task.Delay(5);
        await SetDirectionAsync(x, x.Weight, "higher");   // same direction: a plain re-save
        Assert.False(Flag(await Rank(x), a));

        await Task.Delay(5);
        await SetDirectionAsync(x, x.Weight, "lower");
        Assert.True(Flag(await Rank(x), a));
    }

    [Fact]
    public async Task The_review_filter_lists_decided_plants_whose_ranking_changed_and_counts_them_over_the_whole_population()
    {
        var x = await NewAsync(5);
        foreach (var p in x.Plants.Take(3)) await x.S.Selection.SetDecisionAsync(x.P, x.Pop, p.PlantId, Keep());
        await Task.Delay(5);
        await x.S.ScoreAsync(x.P, new[] { x.Plants[4] }, x.Weight, 3);   // new data: all 3 decisions now need review
        await Task.Delay(5);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[1].PlantId, Keep());   // reviewed again

        var review = (await Rank(x, new RankingQuery(1, 1, null, "review", "tag")))!;

        Assert.Equal(2, review.Items.TotalCount);   // paging is over the filtered list
        Assert.Single(review.Items.Items);
        Assert.Equal(2, review.DecisionCounts.ToReview);
        Assert.Equal(3, review.DecisionCounts.Keep);   // the counts ignore the filter
        var page2 = (await Rank(x, new RankingQuery(2, 1, null, "review", "tag")))!;
        var ids = review.Items.Items.Concat(page2.Items.Items).Select(i => i.PlantId).ToList();
        Assert.DoesNotContain(x.Plants[1].PlantId, ids);
        Assert.All(review.Items.Items.Concat(page2.Items.Items), i => Assert.True(i.Decision!.RankingChanged));
        // Nothing decided, or nothing changed: empty.
        var fresh = await NewAsync(2);
        Assert.Equal(0, (await Rank(fresh, Default with { Decision = "review" }))!.Items.TotalCount);
    }

    [Fact]
    public async Task IncludeOrder_returns_every_ranked_plant_id_in_rank_order_unpaged_and_is_null_otherwise()
    {
        var x = await NewAsync(5);
        for (var i = 0; i < 5; i++) await x.S.ScoreAsync(x.P, new[] { x.Plants[i] }, x.Weight, (i + 1) * 10);
        await x.S.Traits.SetTargetAsync(x.P, x.Weight.Id, new TraitTargetRequest { Weight = 3, CutMin = 15 });   // plant 0 is cut
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[4].PlantId, Keep());

        var withOrder = (await Rank(x, new RankingQuery(1, 2, null, "keep", "tag", true)))!;
        var without = (await Rank(x, Default))!;

        Assert.Equal(new[] { x.Plants[4], x.Plants[3], x.Plants[2], x.Plants[1] }.Select(p => p.PlantId), withOrder.RankedPlantIds);
        Assert.Single(withOrder.Items.Items);   // the page and filters do not shrink the order list
        Assert.Null(without.RankedPlantIds);
    }

    [Fact]
    public async Task Trait_details_carry_the_direction_and_the_desired_label()
    {
        var x = await NewAsync(2);
        var colour = await x.S.AddTraitAsync(x.P, "Colour", TraitTypes.Category, "Red", "Green");
        var dto = await x.S.Traits.GetTraitAsync(x.P, colour.Id);
        await x.S.Traits.SetTargetAsync(x.P, colour.Id, new TraitTargetRequest { Weight = 2, DesiredOptionId = dto!.Options[1].Id });

        var r = (await Rank(x))!;

        Assert.Equal("Green", r.Traits.Single(t => t.TraitId == colour.Id).DesiredLabel);
        Assert.Null(r.Traits.Single(t => t.TraitId == colour.Id).Direction);
        var weight = r.Traits.Single(t => t.TraitId == x.Weight.Id);
        Assert.Equal("higher", weight.Direction);
        Assert.Null(weight.DesiredLabel);
    }

    private static bool Flag(RankingDto? r, PlantDto plant) =>
        r!.Items.Items.Single(i => i.PlantId == plant.PlantId).Decision!.RankingChanged;

    // ---- one decision ----

    [Fact]
    public async Task Setting_a_decision_creates_then_replaces_one_row()
    {
        var x = await NewAsync(2);
        var id = x.Plants[0].PlantId;

        var first = (await x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, Keep("sweet")))!;
        Assert.Equal("keep", first.Decision);
        Assert.Equal("sweet", first.Note);
        Assert.Equal(DateTimeKind.Utc, first.DecidedAt.Kind);

        var second = (await x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, new SetDecisionRequest { Decision = "maybe" }))!;
        Assert.Equal("maybe", second.Decision);
        Assert.Null(second.Note);   // a full replace: no note sent, no note kept
        Assert.True(second.DecidedAt >= first.DecidedAt);
        Assert.Equal(1, await x.S.Db.SelectionDecisions.CountAsync());
    }

    [Fact]
    public async Task A_note_is_trimmed_and_blank_becomes_null()
    {
        var x = await NewAsync(1);
        var id = x.Plants[0].PlantId;

        Assert.Equal("fine", (await x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, Keep("  fine  ")))!.Note);
        Assert.Null((await x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, Keep("   ")))!.Note);
    }

    [Theory]
    [InlineData("")]
    [InlineData("KEEP")]
    [InlineData("delete")]
    [InlineData("keep; drop table")]
    public async Task A_bad_decision_value_is_400_invalid_input(string decision)
    {
        var x = await NewAsync(1);

        var ex = await TestServices.Rejects(() => x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[0].PlantId,
            new SetDecisionRequest { Decision = decision }), "invalid_input", 400);

        Assert.Equal("decision", ex.Field);
        Assert.Empty(x.S.Db.SelectionDecisions);
    }

    [Fact]
    public async Task A_note_over_500_characters_or_with_control_characters_is_refused()
    {
        var x = await NewAsync(1);
        var id = x.Plants[0].PlantId;

        Assert.NotNull(await x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, Keep(new string('n', 500))));
        var ex = await TestServices.Rejects(() => x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, Keep(new string('n', 501))), "invalid_input", 400);
        Assert.Equal("note", ex.Field);
        await TestServices.Rejects(() => x.S.Selection.SetDecisionAsync(x.P, x.Pop, id, Keep("bad\u0000note")), "invalid_input", 400);
    }

    [Fact]
    public async Task A_plant_outside_the_population_is_409_and_an_unknown_or_foreign_plant_is_404()
    {
        var x = await NewAsync(2);
        var founder = await x.S.Db.ProjectItems.FirstAsync(i => i.ProjectId == x.P && i.PopulationId != x.Pop);
        await x.S.ProjectAsync("u2", "p2");
        var foreign = await x.S.FounderAsync("p2");

        var ex = await TestServices.Rejects(() => x.S.Selection.SetDecisionAsync(x.P, x.Pop, founder.PlantId, Keep()), "plant_not_in_population", 409);
        Assert.Equal("plantId", ex.Field);
        Assert.Null(await x.S.Selection.SetDecisionAsync(x.P, x.Pop, "no-such-plant", Keep()));
        Assert.Null(await x.S.Selection.SetDecisionAsync(x.P, x.Pop, foreign.PlantId, Keep()));
        Assert.Null(await x.S.Selection.SetDecisionAsync(x.P, 987654, x.Plants[0].PlantId, Keep()));
        Assert.Empty(x.S.Db.SelectionDecisions);
    }

    [Fact]
    public async Task Clearing_is_idempotent_and_removes_only_that_plants_decision()
    {
        var x = await NewAsync(2);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[0].PlantId, Keep());
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[1].PlantId, Keep());

        Assert.True(await x.S.Selection.ClearDecisionAsync(x.P, x.Pop, x.Plants[0].PlantId));
        Assert.True(await x.S.Selection.ClearDecisionAsync(x.P, x.Pop, x.Plants[0].PlantId));

        Assert.Equal(x.Plants[1].PlantId, (await x.S.Db.SelectionDecisions.SingleAsync()).PlantId);
        Assert.False(await x.S.Selection.ClearDecisionAsync(x.P, x.Pop, "no-such-plant"));
        Assert.False(await x.S.Selection.ClearDecisionAsync(x.P, 987654, x.Plants[0].PlantId));
        var founder = await x.S.Db.ProjectItems.FirstAsync(i => i.ProjectId == x.P && i.PopulationId != x.Pop);
        await TestServices.Rejects(() => x.S.Selection.ClearDecisionAsync(x.P, x.Pop, founder.PlantId), "plant_not_in_population", 409);
    }

    // ---- bulk ----

    private static BulkDecisionsRequest Bulk(params (string Plant, string? Decision)[] items) =>
        new() { Items = items.Select(i => new BulkDecisionItem { PlantId = i.Plant, Decision = i.Decision }).ToList() };

    [Fact]
    public async Task Bulk_sets_and_clears_and_keeps_existing_notes()
    {
        var x = await NewAsync(4);
        var ids = x.Plants.Select(p => p.PlantId).ToList();
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, ids[0], Keep("first note"));
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, ids[1], Keep("clear me"));

        var result = (await x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((ids[0], "discard"), (ids[1], null), (ids[2], "maybe"))))!;

        Assert.Equal(2, result.Saved);
        Assert.Equal(1, result.Cleared);
        var rows = await x.S.Db.SelectionDecisions.OrderBy(d => d.PlantId).ToListAsync();
        Assert.Equal(2, rows.Count);
        var first = rows.Single(d => d.PlantId == ids[0]);
        Assert.Equal("discard", first.Decision);
        Assert.Equal("first note", first.Note);    // the note survives a bulk change
        Assert.Equal("maybe", rows.Single(d => d.PlantId == ids[2]).Decision);
        Assert.Null(rows.Single(d => d.PlantId == ids[2]).Note);
    }

    [Fact]
    public async Task Bulk_clearing_a_plant_without_a_decision_is_fine()
    {
        var x = await NewAsync(2);

        var result = (await x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((x.Plants[0].PlantId, null))))!;

        Assert.Equal(0, result.Saved);
        Assert.Equal(1, result.Cleared);
    }

    [Fact]
    public async Task Bulk_with_a_foreign_or_unknown_plant_is_null_and_writes_nothing()
    {
        var x = await NewAsync(3);
        await x.S.ProjectAsync("u2", "p2");
        var foreign = await x.S.FounderAsync("p2");

        Assert.Null(await x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((x.Plants[0].PlantId, "keep"), (foreign.PlantId, "keep"))));
        Assert.Null(await x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((x.Plants[0].PlantId, "keep"), ("nope", "keep"))));
        Assert.Null(await x.S.Selection.BulkAsync(x.P, 987654, Bulk((x.Plants[0].PlantId, "keep"))));
        Assert.Empty(x.S.Db.SelectionDecisions);
    }

    [Fact]
    public async Task Bulk_with_a_plant_of_another_population_is_409_and_writes_nothing()
    {
        var x = await NewAsync(3);
        var founder = await x.S.Db.ProjectItems.FirstAsync(i => i.ProjectId == x.P && i.PopulationId != x.Pop);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[1].PlantId, Keep("stay"));

        var ex = await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop,
            Bulk((x.Plants[0].PlantId, "keep"), (x.Plants[1].PlantId, null), (founder.PlantId, "keep"))), "plant_not_in_population", 409);

        Assert.Equal("items[2].plantId", ex.Field);
        var row = await x.S.Db.SelectionDecisions.SingleAsync();
        Assert.Equal(x.Plants[1].PlantId, row.PlantId);
        Assert.Equal("stay", row.Note);
    }

    [Fact]
    public async Task Bulk_request_shape_errors_are_400_and_nothing_is_written()
    {
        var x = await NewAsync(2);
        var id = x.Plants[0].PlantId;

        var dup = await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((id, "keep"), (id, "maybe"))), "invalid_input", 400);
        Assert.Equal("items[1].plantId", dup.Field);
        var empty = await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((" ", "keep"))), "invalid_input", 400);
        Assert.Equal("items[0].plantId", empty.Field);
        await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((new string('x', 256), "keep"))), "invalid_input", 400);
        var bad = await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop, Bulk((id, "keep"), (x.Plants[1].PlantId, "bogus"))), "invalid_input", 400);
        Assert.Equal("items[1].decision", bad.Field);
        await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop, new BulkDecisionsRequest { Items = new() }), "invalid_input", 400);

        Assert.Empty(x.S.Db.SelectionDecisions);
    }

    [Fact]
    public async Task Bulk_over_1000_items_is_refused_and_exactly_1000_is_allowed()
    {
        var x = await NewAsync(2);
        var tooMany = new BulkDecisionsRequest
        {
            Items = Enumerable.Range(0, 1001).Select(i => new BulkDecisionItem { PlantId = "p" + i, Decision = "keep" }).ToList(),
        };

        await TestServices.Rejects(() => x.S.Selection.BulkAsync(x.P, x.Pop, tooMany), "invalid_input", 400);

        // 1000 unknown ids pass the shape check and then answer "not found".
        tooMany.Items.RemoveAt(1000);
        Assert.Null(await x.S.Selection.BulkAsync(x.P, x.Pop, tooMany));
    }

    [Fact]
    public async Task Bulk_over_a_whole_population_of_1000_plants_works()
    {
        var x = await NewAsync(1000);
        var items = x.Plants.Select((p, i) => new BulkDecisionItem { PlantId = p.PlantId, Decision = i % 2 == 0 ? "keep" : "discard" }).ToList();

        var result = (await x.S.Selection.BulkAsync(x.P, x.Pop, new BulkDecisionsRequest { Items = items }))!;

        Assert.Equal(1000, result.Saved);
        Assert.Equal(1000, await x.S.Db.SelectionDecisions.CountAsync());
        Assert.Equal(500, (await Rank(x, new RankingQuery(1, 1, null, null, null)))!.DecisionCounts.Keep);
    }

    // ---- kept ----

    [Fact]
    public async Task The_kept_read_returns_only_keep_for_this_population_in_tag_order()
    {
        var x = await NewAsync(4);
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[2].PlantId, Keep("c"));
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[0].PlantId, Keep("a"));
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[1].PlantId, new SetDecisionRequest { Decision = "maybe" });
        await x.S.Selection.SetDecisionAsync(x.P, x.Pop, x.Plants[3].PlantId, new SetDecisionRequest { Decision = "discard" });
        var founder = await x.S.Db.ProjectItems.FirstAsync(i => i.ProjectId == x.P && i.PopulationId != x.Pop);
        await x.S.ProjectAsync("u2", "p2");
        var other = await x.S.FounderAsync("p2");
        await x.S.Selection.SetDecisionAsync("p2", other.PopulationId, other.PlantId, Keep("not yours"));

        var page = (await x.S.Selection.GetKeptPageAsync(x.P, x.Pop, 1, 10))!;
        var all = await x.S.Selection.GetKeptPlantsAsync(x.P, x.Pop);

        Assert.Equal(2, page.TotalCount);
        Assert.Equal(new[] { "a", "c" }, page.Items.Select(i => i.Note));
        Assert.Equal(page.Items.Select(i => i.PlantId), all.Select(i => i.PlantId));
        Assert.All(page.Items, i => Assert.NotEmpty(i.Tag));
        Assert.Empty(await x.S.Selection.GetKeptPlantsAsync(x.P, founder.PopulationId));
        Assert.DoesNotContain(all, k => k.Note == "not yours");
    }

    [Fact]
    public async Task The_kept_read_pages()
    {
        var x = await NewAsync(5);
        await x.S.Selection.BulkAsync(x.P, x.Pop, new BulkDecisionsRequest
        {
            Items = x.Plants.Select(p => new BulkDecisionItem { PlantId = p.PlantId, Decision = "keep" }).ToList(),
        });

        var page = (await x.S.Selection.GetKeptPageAsync(x.P, x.Pop, 2, 2))!;

        Assert.Equal(5, page.TotalCount);
        Assert.Equal(2, page.Items.Count);
        Assert.Equal(2, page.Page);
    }

    // ---- scale ----

    [Fact]
    public async Task A_population_of_500_plants_with_several_traits_ranks_correctly_and_quickly()
    {
        var x = await NewAsync(500);
        var rnd = new Random(7);
        var colour = await x.S.AddTraitAsync(x.P, "Colour", TraitTypes.Category, "Red", "Green");
        var flag = await x.S.AddTraitAsync(x.P, "Resistant", TraitTypes.Boolean);
        await SetDirectionAsync(x, flag, "higher");
        await x.S.Traits.SetTargetAsync(x.P, flag.Id, new TraitTargetRequest { Weight = 2 });
        var colourDto = await x.S.Traits.GetTraitAsync(x.P, colour.Id);
        await x.S.Traits.SetTargetAsync(x.P, colour.Id, new TraitTargetRequest { Weight = 2, DesiredOptionId = colourDto!.Options[1].Id });
        await x.S.Traits.SetTargetAsync(x.P, x.Weight.Id, new TraitTargetRequest { Weight = 3, CutMax = 95 });

        foreach (var p in x.Plants)
        {
            if (rnd.Next(10) > 0) await x.S.ScoreAsync(x.P, new[] { p }, x.Weight, rnd.Next(1, 100));
            if (rnd.Next(10) > 0) await x.S.ScoreAsync(x.P, new[] { p }, x.Flavour, (rnd.Next(5) + 1).ToString());
            if (rnd.Next(10) > 0) await x.S.ScoreAsync(x.P, new[] { p }, colour, rnd.Next(2) == 0 ? "Red" : "Green");
            if (rnd.Next(10) > 0) await x.S.ScoreAsync(x.P, new[] { p }, flag, rnd.Next(2) == 0);
        }

        var sw = System.Diagnostics.Stopwatch.StartNew();
        var r = (await Rank(x, new RankingQuery(1, 500, null, null, null)))!;
        sw.Stop();

        Assert.True(sw.ElapsedMilliseconds < 2000, $"took {sw.ElapsedMilliseconds} ms");
        Assert.Equal(500, r.PlantCount);
        Assert.Equal(500, r.RankedCount + r.CutCount);
        Assert.True(r.CutCount > 0);
        Assert.Equal(r.RankedCount, r.Items.Items.Count);
        Assert.Equal(Enumerable.Range(1, r.RankedCount), r.Items.Items.Select(i => i.Rank!.Value));
        var scored = r.Items.Items.Where(i => i.Score is not null).Select(i => i.Score!.Value).ToList();
        Assert.Equal(scored.OrderByDescending(s => s), scored);
        Assert.Equal(4, r.ScoredTraitCount);
    }
}
