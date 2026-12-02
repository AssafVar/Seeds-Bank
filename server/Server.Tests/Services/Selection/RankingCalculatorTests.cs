using System.Diagnostics;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Selection;

namespace SeedsBank.Server.Tests.Services.Selection;

// The pure ranking maths: no database.
public class RankingCalculatorTests
{
    private static TraitSpec Number(int id, string? direction, int weight, decimal? cutMin = null, decimal? cutMax = null, string? name = null) =>
        new(id, name ?? $"T{id}", TraitTypes.Number, direction, weight, null, cutMin, cutMax, null, null, Array.Empty<OptionSpec>());

    private static readonly OptionSpec[] Levels =
    {
        new(101, "1", 1), new(102, "2", 2), new(103, "3", 3), new(104, "4", 4), new(105, "5", 5),
    };

    private static TraitSpec Scale(int id, string? direction, int weight, int? cutOptionId = null) =>
        new(id, $"T{id}", TraitTypes.Scale, direction, weight, null, null, null, cutOptionId, null, Levels);

    private static TraitSpec Flag(int id, string? direction, int weight, bool? cutBool = null) =>
        new(id, $"T{id}", TraitTypes.Boolean, direction, weight, null, null, null, null, cutBool, Array.Empty<OptionSpec>());

    private static readonly OptionSpec[] Colours = { new(201, "Red", 1), new(202, "Green", 2), new(203, "Yellow", 3) };

    private static TraitSpec Colour(int id, int weight, int? desired = null, int? cutOptionId = null) =>
        new(id, $"T{id}", TraitTypes.Category, null, weight, desired, null, null, cutOptionId, null, Colours);

    private static PlantValues Plant(string tag, params (int Trait, PlantValue Value)[] values) =>
        new("id-" + tag, tag, values.ToDictionary(v => v.Trait, v => v.Value));

    private static (int, PlantValue) N(int trait, decimal v) => (trait, new PlantValue(v, null, null));
    private static (int, PlantValue) O(int trait, int option) => (trait, new PlantValue(null, null, option));
    private static (int, PlantValue) B(int trait, bool v) => (trait, new PlantValue(null, v, null));

    private static PlantOutcome Of(RankingResult r, string tag) => r.InputOrder.Single(o => o.Tag == tag);

    // ---- scaling, direction, weights ----

    [Fact]
    public void Number_higher_scales_worst_to_zero_and_best_to_hundred()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 3) },
            new[] { Plant("a", N(1, 10)), Plant("b", N(1, 20)), Plant("c", N(1, 15)) });

        Assert.Equal(0m, Of(r, "a").Score);
        Assert.Equal(100m, Of(r, "b").Score);
        Assert.Equal(50m, Of(r, "c").Score);
        Assert.Equal(new[] { "b", "c", "a" }, r.Ranked.Select(o => o.Tag));
        Assert.Equal(new int?[] { 1, 2, 3 }, r.Ranked.Select(o => o.Rank));
        Assert.Equal(1, r.ScoredTraitCount);
        Assert.Equal(RankingTraitStates.Scored, r.Traits.Single().State);
    }

    [Fact]
    public void Number_lower_flips_the_scale()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "lower", 1) },
            new[] { Plant("a", N(1, 10)), Plant("b", N(1, 20)) });

        Assert.Equal(100m, Of(r, "a").Score);
        Assert.Equal(0m, Of(r, "b").Score);
        Assert.Equal("a", r.Ranked[0].Tag);
    }

    [Fact]
    public void Weights_combine_traits_and_weight_zero_is_ignored()
    {
        // a: T1 100, T2 0 -> (5*100 + 1*0)/6 = 83.3 ; b: T1 0, T2 100 -> 16.7.
        var traits = new[] { Number(1, "higher", 5), Number(2, "higher", 1), Number(3, "higher", 0) };
        var r = RankingCalculator.Calculate(traits, new[]
        {
            Plant("a", N(1, 2), N(2, 1), N(3, 1)),
            Plant("b", N(1, 1), N(2, 2), N(3, 9)),
        });

        Assert.Equal(83.3m, Of(r, "a").Score);
        Assert.Equal(16.7m, Of(r, "b").Score);
        Assert.Equal(2, r.ScoredTraitCount);
        // Weight 0 and no limit: the trait is not part of the ranking at all.
        Assert.DoesNotContain(r.Traits, t => t.TraitId == 3);
        Assert.Equal(2, Of(r, "a").Contributions.Count);
    }

    [Fact]
    public void Scale_uses_option_position_and_follows_direction()
    {
        var plants = new[] { Plant("a", O(1, 101)), Plant("b", O(1, 105)), Plant("c", O(1, 103)) };

        var higher = RankingCalculator.Calculate(new[] { Scale(1, "higher", 1) }, plants);
        Assert.Equal(new[] { "b", "c", "a" }, higher.Ranked.Select(o => o.Tag));
        Assert.Equal(50m, Of(higher, "c").Score);

        var lower = RankingCalculator.Calculate(new[] { Scale(1, "lower", 1) }, plants);
        Assert.Equal(new[] { "a", "c", "b" }, lower.Ranked.Select(o => o.Tag));
    }

    [Fact]
    public void Boolean_true_is_best_when_higher_and_worst_when_lower()
    {
        var plants = new[] { Plant("yes", B(1, true)), Plant("no", B(1, false)) };

        Assert.Equal("yes", RankingCalculator.Calculate(new[] { Flag(1, "higher", 2) }, plants).Ranked[0].Tag);
        Assert.Equal("no", RankingCalculator.Calculate(new[] { Flag(1, "lower", 2) }, plants).Ranked[0].Tag);
    }

    [Fact]
    public void Category_with_a_desired_value_gives_full_marks_or_zero()
    {
        var r = RankingCalculator.Calculate(new[] { Colour(1, 4, desired: 202) },
            new[] { Plant("red", O(1, 201)), Plant("green", O(1, 202)), Plant("yellow", O(1, 203)) });

        Assert.Equal(100m, Of(r, "green").Score);
        Assert.Equal(0m, Of(r, "red").Score);
        Assert.Equal(0m, Of(r, "yellow").Score);
        Assert.Equal("Green", Of(r, "green").Contributions.Single().OptionLabel);
        // Ties between red and yellow keep the input (tag) order.
        Assert.Equal(new[] { "green", "red", "yellow" }, r.Ranked.Select(o => o.Tag));
    }

    [Fact]
    public void Category_with_a_weight_but_no_desired_value_does_not_score()
    {
        var r = RankingCalculator.Calculate(new[] { Colour(1, 3) }, new[] { Plant("a", O(1, 201)) });

        Assert.Equal(RankingTraitStates.NoDesiredValue, r.Traits.Single().State);
        Assert.Null(Of(r, "a").Score);
        Assert.Equal(0, r.ScoredTraitCount);
    }

    [Fact]
    public void Weight_without_a_direction_reports_no_direction()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, null, 3), Number(2, "none", 2) },
            new[] { Plant("a", N(1, 1), N(2, 1)), Plant("b", N(1, 2), N(2, 2)) });

        Assert.All(r.Traits, t => Assert.Equal(RankingTraitStates.NoDirection, t.State));
        Assert.All(r.Ranked, o => Assert.Null(o.Score));
    }

    [Fact]
    public void Text_traits_are_left_out()
    {
        var text = new TraitSpec(9, "Notes", TraitTypes.Text, null, 5, null, null, null, null, null, Array.Empty<OptionSpec>());
        var r = RankingCalculator.Calculate(new[] { text }, new[] { Plant("a") });

        Assert.Empty(r.Traits);
        Assert.Null(Of(r, "a").Score);
    }

    // ---- degenerate input ----

    [Fact]
    public void Same_value_for_all_is_excluded_without_dividing_by_zero()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 3), Number(2, "higher", 1) },
            new[] { Plant("a", N(1, 5), N(2, 1)), Plant("b", N(1, 5), N(2, 3)) });

        Assert.Equal(RankingTraitStates.SameForAll, r.Traits.Single(t => t.TraitId == 1).State);
        // Only T2 counts: b is best.
        Assert.Equal(100m, Of(r, "b").Score);
        Assert.Equal(0m, Of(r, "a").Score);
        Assert.Equal(1, r.ScoredTraitCount);
    }

    [Fact]
    public void A_single_plant_is_same_for_all_with_no_score_and_rank_one()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 3) }, new[] { Plant("only", N(1, 7)) });

        Assert.Equal(RankingTraitStates.SameForAll, r.Traits.Single().State);
        var only = Assert.Single(r.Ranked);
        Assert.Equal(1, only.Rank);
        Assert.Null(only.Score);
        Assert.False(only.Incomplete);
    }

    [Fact]
    public void All_plants_equal_keep_the_tag_order_and_have_no_score()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 3) },
            new[] { Plant("a", N(1, 4)), Plant("b", N(1, 4)), Plant("c", N(1, 4)) });

        Assert.Equal(new[] { "a", "b", "c" }, r.Ranked.Select(o => o.Tag));
        Assert.All(r.Ranked, o => Assert.Null(o.Score));
    }

    [Fact]
    public void An_empty_population_gives_an_empty_result()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 3) }, Array.Empty<PlantValues>());

        Assert.Empty(r.Ranked);
        Assert.Empty(r.Cut);
        Assert.Equal(RankingTraitStates.NoValues, r.Traits.Single().State);
    }

    [Fact]
    public void No_targets_set_ranks_nobody_and_keeps_tag_order()
    {
        var r = RankingCalculator.Calculate(
            new[] { Number(1, null, 0), Scale(2, "higher", 0) },
            new[] { Plant("a", N(1, 9)), Plant("b", N(1, 1)) });

        Assert.Empty(r.Traits);
        Assert.Equal(0, r.ScoredTraitCount);
        Assert.Equal(new[] { "a", "b" }, r.Ranked.Select(o => o.Tag));
        Assert.All(r.Ranked, o => { Assert.Null(o.Score); Assert.False(o.Incomplete); });
        Assert.Empty(RankingCalculator.Calculate(Array.Empty<TraitSpec>(), Array.Empty<PlantValues>()).Ranked);
    }

    [Fact]
    public void A_trait_nobody_has_a_value_for_is_no_values()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 3) }, new[] { Plant("a"), Plant("b") });

        Assert.Equal(RankingTraitStates.NoValues, r.Traits.Single().State);
        Assert.All(r.Ranked, o => { Assert.Null(o.Score); Assert.True(o.Incomplete); });
    }

    // ---- missing values ----

    [Fact]
    public void A_missing_value_is_scored_on_the_other_traits_and_flagged_incomplete()
    {
        var traits = new[] { Number(1, "higher", 1), Number(2, "higher", 1) };
        var r = RankingCalculator.Calculate(traits, new[]
        {
            Plant("a", N(1, 0), N(2, 0)),
            Plant("b", N(1, 10), N(2, 10)),
            Plant("c", N(1, 10)),            // no T2
        });

        var c = Of(r, "c");
        Assert.True(c.Incomplete);
        Assert.Equal(100m, c.Score);
        Assert.Equal(new[] { 2 }, c.Missing.Select(m => m.TraitId));
        Assert.Single(c.Contributions);
        Assert.False(Of(r, "b").Incomplete);
    }

    [Fact]
    public void An_incomplete_plant_sorts_below_a_complete_plant_with_the_same_score()
    {
        var traits = new[] { Number(1, "higher", 1), Number(2, "higher", 1) };
        var r = RankingCalculator.Calculate(traits, new[]
        {
            Plant("a-incomplete", N(1, 10)),
            Plant("b-complete", N(1, 10), N(2, 10)),
            Plant("c-low", N(1, 0), N(2, 0)),
        });

        Assert.Equal(new[] { "b-complete", "a-incomplete", "c-low" }, r.Ranked.Select(o => o.Tag));
    }

    [Fact]
    public void Plants_with_no_score_sort_after_scored_plants()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 1) },
            new[] { Plant("a"), Plant("b", N(1, 1)), Plant("c", N(1, 2)) });

        Assert.Equal(new[] { "c", "b", "a" }, r.Ranked.Select(o => o.Tag));
        Assert.Null(Of(r, "a").Score);
    }

    [Fact]
    public void Equal_scores_keep_the_tag_order()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 1) },
            new[] { Plant("a", N(1, 5)), Plant("b", N(1, 9)), Plant("c", N(1, 5)), Plant("d", N(1, 9)), Plant("e", N(1, 1)) });

        Assert.Equal(new[] { "b", "d", "a", "c", "e" }, r.Ranked.Select(o => o.Tag));
    }

    [Fact]
    public void Scores_round_to_one_decimal_away_from_zero()
    {
        // 1/6 of the way: 16.666... -> 16.7; an exact midpoint (0.15) goes up to 0.2.
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 1) },
            new[] { Plant("lo", N(1, 0)), Plant("mid", N(1, 1)), Plant("hi", N(1, 6)) });
        Assert.Equal(16.7m, Of(r, "mid").Score);

        var up = RankingCalculator.Calculate(new[] { Number(1, "higher", 1) },
            new[] { Plant("lo", N(1, 0)), Plant("mid", N(1, 3)), Plant("hi", N(1, 2000)) });
        Assert.Equal(0.2m, Of(up, "mid").Score);
    }

    // ---- cuts ----

    [Fact]
    public void Number_cuts_remove_plants_below_min_and_above_max_and_list_the_reason()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, "higher", 1, cutMin: 5, cutMax: 20) },
            new[] { Plant("low", N(1, 4)), Plant("ok", N(1, 10)), Plant("high", N(1, 21)), Plant("edge", N(1, 5)) });

        Assert.Equal(new[] { "low", "high" }, r.Cut.Select(o => o.Tag));
        Assert.Equal(CutRuleNames.BelowMin, Of(r, "low").CutReasons.Single().Rule);
        Assert.Equal("4", Of(r, "low").CutReasons.Single().ValueLabel);
        Assert.Equal("5", Of(r, "low").CutReasons.Single().LimitLabel);
        Assert.Equal(CutRuleNames.AboveMax, Of(r, "high").CutReasons.Single().Rule);
        Assert.Equal(new[] { "ok", "edge" }, r.Ranked.Select(o => o.Tag));
        Assert.All(r.Cut, o => { Assert.Null(o.Rank); Assert.Null(o.Score); });
    }

    [Fact]
    public void A_cut_works_with_weight_zero_and_no_direction()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, null, 0, cutMax: 3) },
            new[] { Plant("a", N(1, 2)), Plant("b", N(1, 4)) });

        Assert.Equal("b", Assert.Single(r.Cut).Tag);
        Assert.Equal(RankingTraitStates.CutOnly, r.Traits.Single().State);
        Assert.Null(Of(r, "a").Score);
    }

    [Fact]
    public void Scale_cut_means_worse_than_the_level_and_follows_the_direction()
    {
        var plants = new[] { Plant("p1", O(1, 101)), Plant("p3", O(1, 103)), Plant("p5", O(1, 105)) };

        // Higher is better, cut if worse than 3: level 1 goes, 3 and 5 stay.
        var higher = RankingCalculator.Calculate(new[] { Scale(1, "higher", 0, cutOptionId: 103) }, plants);
        Assert.Equal(new[] { "p1" }, higher.Cut.Select(o => o.Tag));
        var reason = Of(higher, "p1").CutReasons.Single();
        Assert.Equal(CutRuleNames.WorseThanLevel, reason.Rule);
        Assert.Equal("1", reason.ValueLabel);
        Assert.Equal("3", reason.LimitLabel);

        // Lower is better, cut if worse than 3: level 5 goes.
        var lower = RankingCalculator.Calculate(new[] { Scale(1, "lower", 0, cutOptionId: 103) }, plants);
        Assert.Equal(new[] { "p5" }, lower.Cut.Select(o => o.Tag));
    }

    [Fact]
    public void A_scale_cut_is_inactive_without_a_direction()
    {
        var r = RankingCalculator.Calculate(new[] { Scale(1, null, 0, cutOptionId: 103) },
            new[] { Plant("p1", O(1, 101)), Plant("p5", O(1, 105)) });

        Assert.Empty(r.Cut);
        Assert.Equal(RankingTraitStates.NoDirection, r.Traits.Single().State);
    }

    [Fact]
    public void Boolean_and_category_cuts_require_the_value()
    {
        var flag = RankingCalculator.Calculate(new[] { Flag(1, null, 0, cutBool: true) },
            new[] { Plant("yes", B(1, true)), Plant("no", B(1, false)) });
        Assert.Equal("no", Assert.Single(flag.Cut).Tag);
        Assert.Equal(CutRuleNames.NotRequired, Of(flag, "no").CutReasons.Single().Rule);

        var colour = RankingCalculator.Calculate(new[] { Colour(1, 0, cutOptionId: 202) },
            new[] { Plant("red", O(1, 201)), Plant("green", O(1, 202)) });
        Assert.Equal("red", Assert.Single(colour.Cut).Tag);
        var reason = Of(colour, "red").CutReasons.Single();
        Assert.Equal("Red", reason.ValueLabel);
        Assert.Equal("Green", reason.LimitLabel);
    }

    [Fact]
    public void Several_failed_limits_are_all_listed()
    {
        var traits = new[] { Number(1, "higher", 1, cutMin: 5), Flag(2, null, 0, cutBool: true) };
        var r = RankingCalculator.Calculate(traits, new[] { Plant("bad", N(1, 1), B(2, false)), Plant("good", N(1, 9), B(2, true)) });

        Assert.Equal(2, Of(r, "bad").CutReasons.Count);
        Assert.Equal(new[] { 1, 2 }, Of(r, "bad").CutReasons.Select(c => c.TraitId));
    }

    [Fact]
    public void Cut_plants_are_left_out_of_the_scaling()
    {
        // Without the cut, "huge" would make a = 0 and b = 10; with it, a and b span the scale.
        var traits = new[] { Number(1, "higher", 1, cutMax: 100) };
        var r = RankingCalculator.Calculate(traits, new[] { Plant("a", N(1, 1)), Plant("b", N(1, 11)), Plant("huge", N(1, 1000)) });

        Assert.Equal(0m, Of(r, "a").Score);
        Assert.Equal(100m, Of(r, "b").Score);
        Assert.Equal("huge", Assert.Single(r.Cut).Tag);
        Assert.Equal(new[] { "b", "a" }, r.Ranked.Select(o => o.Tag));
    }

    [Fact]
    public void A_missing_value_on_a_cut_trait_does_not_cut_and_marks_the_plant_incomplete()
    {
        var r = RankingCalculator.Calculate(new[] { Number(1, null, 0, cutMin: 5) },
            new[] { Plant("unknown"), Plant("fine", N(1, 9)) });

        Assert.Empty(r.Cut);
        var unknown = Of(r, "unknown");
        Assert.True(unknown.Incomplete);
        Assert.Equal(1, unknown.Missing.Single().TraitId);
        Assert.False(Of(r, "fine").Incomplete);
    }

    [Fact]
    public void A_value_that_is_not_one_of_the_traits_options_counts_as_missing()
    {
        var r = RankingCalculator.Calculate(new[] { Scale(1, "higher", 1) },
            new[] { Plant("odd", O(1, 999)), Plant("a", O(1, 101)), Plant("b", O(1, 105)) });

        Assert.True(Of(r, "odd").Incomplete);
    }

    // ---- scale ----

    [Fact]
    public void Five_hundred_plants_with_twenty_traits_rank_fast_and_consistently()
    {
        var rnd = new Random(42);
        var traits = Enumerable.Range(1, 20).Select(i => Number(i, i % 2 == 0 ? "higher" : "lower", 1 + i % 5, i == 3 ? 10m : null)).ToList();
        var plants = Enumerable.Range(0, 500).Select(p => new PlantValues($"id{p}", $"T{p:D4}",
            traits.Where(_ => rnd.Next(10) > 0).ToDictionary(t => t.TraitId, _ => new PlantValue(rnd.Next(0, 100), null, null)))).ToList();

        RankingCalculator.Calculate(traits, plants); // warm up
        var sw = Stopwatch.StartNew();
        var r = RankingCalculator.Calculate(traits, plants);
        sw.Stop();

        Assert.True(sw.ElapsedMilliseconds < 200, $"took {sw.ElapsedMilliseconds} ms");
        Assert.Equal(500, r.Ranked.Count + r.Cut.Count);
        Assert.Equal(Enumerable.Range(1, r.Ranked.Count), r.Ranked.Select(o => o.Rank!.Value));
        Assert.All(r.Ranked.Where(o => o.Score is not null), o => Assert.InRange(o.Score!.Value, 0m, 100m));
    }
}
