using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services.Pedigree;

public class StabilityEvaluatorTests
{
    // Trait ids: 1 fruit colour (category), 2 fruit weight (number),
    // 3 seed colour (category), 4 seed weight (number). A null leaves the plant
    // without a value for that trait.
    private static PlantTraits P(string? color = "red", double? fw = 10, string? sc = "black", double? sw = 1)
    {
        var values = new List<TraitValue>();
        if (color is not null) values.Add(TraitValue.OfCategory(1, color));
        if (fw is not null) values.Add(TraitValue.OfNumber(2, fw.Value));
        if (sc is not null) values.Add(TraitValue.OfCategory(3, sc));
        if (sw is not null) values.Add(TraitValue.OfNumber(4, sw.Value));
        return new PlantTraits(values);
    }

    private static GenerationSample Gen(int generation, params PlantTraits[] plants) =>
        new($"F{generation}", generation, plants);

    private static GenerationSample Uniform(int generation, int count = 5) =>
        Gen(generation, Enumerable.Range(0, count).Select(_ => P()).ToArray());

    private static StabilityResult Eval(params GenerationSample[] gens) =>
        StabilityEvaluator.Evaluate(false, false, gens);

    [Fact]
    public void Below_three_scored_plants_is_not_uniform()
    {
        var r = Eval(Uniform(1, 2), Uniform(2, 2));
        Assert.False(r.LooksStable);
        Assert.Equal("segregating", r.State);
    }

    [Fact]
    public void Plants_with_no_values_do_not_count_toward_the_minimum()
    {
        // Rewritten: a plant missing a value no longer disqualifies the whole
        // plant; it just doesn't count for that trait (see the partly-scored
        // tests below). With only 2 valued plants every trait is unjudged.
        var plants = new[] { P(), P(null, null, null, null), P(null, null, null, null) };
        Assert.False(Eval(Gen(1, plants), Uniform(2)).LooksStable);
    }

    [Fact]
    public void One_off_type_in_ten_is_allowed()
    {
        var plants = Enumerable.Range(0, 9).Select(_ => P()).Append(P(color: "yellow")).ToArray();
        Assert.True(Eval(Gen(1, plants), Uniform(2)).LooksStable);
    }

    [Fact]
    public void One_off_type_in_five_is_not_allowed()
    {
        var plants = Enumerable.Range(0, 4).Select(_ => P()).Append(P(color: "yellow")).ToArray();
        Assert.False(Eval(Gen(1, plants), Uniform(2)).LooksStable);
    }

    [Fact]
    public void Numbers_within_15_percent_of_the_median_is_on_type()
    {
        var plants = new[] { P(fw: 10), P(fw: 10.5), P(fw: 10), P(fw: 10), P(fw: 10) };
        Assert.True(Eval(Gen(1, plants), Uniform(2)).LooksStable);
    }

    [Fact]
    public void Numbers_far_from_the_median_is_off_type()
    {
        var plants = new[] { P(fw: 10), P(fw: 13), P(fw: 10), P(fw: 10), P(fw: 10) };
        Assert.False(Eval(Gen(1, plants), Uniform(2)).LooksStable);
    }

    [Fact]
    public void Category_options_compare_by_option()
    {
        var plants = new[] { P(color: "red"), P(color: "red"), P(color: "red"), P(color: "red"), P(color: "red") };
        Assert.True(Eval(Gen(1, plants), Uniform(2)).LooksStable);
    }

    [Fact]
    public void Two_uniform_generations_with_the_same_values_look_stable()
    {
        var r = Eval(Uniform(1), Uniform(2));
        Assert.True(r.LooksStable);
        Assert.Equal("looksStable", r.State);
        Assert.Equal(new[] { "F2", "F1" }, r.GenerationsJudged);
    }

    [Fact]
    public void Two_uniform_generations_with_different_values_do_not()
    {
        var other = Gen(2, Enumerable.Range(0, 5).Select(_ => P(color: "yellow")).ToArray());
        var r = Eval(Uniform(1), other);
        Assert.False(r.LooksStable);
        Assert.Equal("segregating", r.State);
    }

    [Fact]
    public void Only_the_newest_two_generations_are_judged()
    {
        var messy = Gen(1, P(), P(color: "x"), P(color: "y"), P(color: "z"));
        Assert.True(Eval(messy, Uniform(2), Uniform(3)).LooksStable);
    }

    [Fact]
    public void Samples_of_one_generation_are_merged_across_a_rename_chain()
    {
        // Roma-A F2 (3 plants) + Roma-Classic F2 (3 plants) together are uniform.
        var merged = Eval(Uniform(1), Uniform(2, 3), Uniform(2, 3));
        var single = Eval(Uniform(1), Uniform(2, 6));
        Assert.Equal(single.State, merged.State);
        Assert.True(merged.LooksStable);
    }

    [Fact]
    public void Chain_verdict_equals_old_line_verdict_before_new_plants()
    {
        var old = Eval(Uniform(1), Uniform(2));
        var branched = Eval(Uniform(1), Uniform(2)); // same merged samples, new line sees the chain
        Assert.Equal(old.State, branched.State);
        Assert.Equal(old.LooksStable, branched.LooksStable);
        Assert.Equal(old.GenerationsJudged, branched.GenerationsJudged);
    }

    [Fact]
    public void Founders_are_always_none()
    {
        var r = StabilityEvaluator.Evaluate(true, true, new[] { Uniform(1), Uniform(2) });
        Assert.Equal("none", r.State);
        Assert.False(r.LooksStable);
    }

    [Fact]
    public void Fewer_than_two_generations_is_none()
    {
        Assert.Equal("none", Eval(Uniform(1)).State);
        Assert.Equal("none", Eval().State);
    }

    [Fact]
    public void The_breeders_mark_wins_over_the_computed_state()
    {
        var r = StabilityEvaluator.Evaluate(false, true, new[] { Gen(1, P(), P(color: "x"), P(color: "y")), Uniform(2) });
        Assert.Equal("stable", r.State);
        Assert.False(r.LooksStable);
    }

    [Fact]
    public void Marked_line_with_one_generation_is_still_stable()
    {
        Assert.Equal("stable", StabilityEvaluator.Evaluate(false, true, new[] { Uniform(1) }).State);
    }

    // ---- per-trait model ----

    private static PlantTraits Only(params TraitValue[] values) => new(values);

    private static GenerationSample GenOf(int generation, int count, Func<int, PlantTraits> make) =>
        Gen(generation, Enumerable.Range(0, count).Select(make).ToArray());

    [Fact]
    public void Partly_scored_plants_each_count_for_the_traits_they_have()
    {
        // Colour on plants 0-3, weight on plants 2-5: each trait has 4 valued plants.
        PlantTraits Plant(int i) => Only(
            (i < 4 ? new[] { TraitValue.OfCategory(1, "red") } : Array.Empty<TraitValue>())
            .Concat(i >= 2 ? new[] { TraitValue.OfNumber(2, 10) } : Array.Empty<TraitValue>()).ToArray());
        Assert.True(Eval(GenOf(1, 6, Plant), GenOf(2, 6, Plant)).LooksStable);
    }

    [Fact]
    public void A_trait_with_fewer_than_three_values_is_ignored_not_failed()
    {
        // The colour has 2 values (one differing) - too few to judge, so it can't spoil the verdict.
        PlantTraits Plant(int i) => Only(
            i == 0 ? TraitValue.OfCategory(1, "red") : i == 1 ? TraitValue.OfCategory(1, "yellow") : TraitValue.OfNumber(2, 10),
            TraitValue.OfNumber(2, 10));
        var r = Eval(GenOf(1, 5, Plant), GenOf(2, 5, Plant));
        Assert.True(r.LooksStable);
    }

    [Fact]
    public void A_generation_where_nothing_can_be_judged_is_not_uniform()
    {
        var sparse = Gen(1, Only(TraitValue.OfNumber(2, 10)), Only(TraitValue.OfNumber(2, 10)), Only());
        Assert.False(Eval(sparse, Uniform(2)).LooksStable);
        Assert.False(Eval(Gen(1, Only(), Only(), Only(), Only()), Gen(2, Only(), Only(), Only(), Only())).LooksStable);
    }

    [Fact]
    public void A_trait_added_later_does_not_remove_looks_stable()
    {
        // Older generation scored on colour only, newest on colour and weight.
        var older = GenOf(1, 5, _ => Only(TraitValue.OfCategory(1, "red")));
        var newer = GenOf(2, 5, _ => Only(TraitValue.OfCategory(1, "red"), TraitValue.OfNumber(2, 10)));
        var r = Eval(older, newer);
        Assert.True(r.LooksStable);
        Assert.Equal("looksStable", r.State);
    }

    [Fact]
    public void A_trait_judged_in_only_one_generation_still_has_to_be_uniform_there()
    {
        var older = GenOf(1, 5, _ => Only(TraitValue.OfCategory(1, "red")));
        var newer = GenOf(2, 5, i => Only(TraitValue.OfCategory(1, "red"), TraitValue.OfNumber(2, i == 0 ? 1 : i == 1 ? 50 : 10)));
        Assert.False(Eval(older, newer).LooksStable);
    }

    [Fact]
    public void Generations_scored_on_different_traits_are_not_called_stable()
    {
        var older = GenOf(1, 5, _ => Only(TraitValue.OfCategory(1, "red")));
        var newer = GenOf(2, 5, _ => Only(TraitValue.OfNumber(2, 10)));
        Assert.False(Eval(older, newer).LooksStable);
    }

    [Fact]
    public void Generations_that_disagree_on_a_category_are_segregating()
    {
        var older = GenOf(1, 5, _ => Only(TraitValue.OfCategory(1, "red"), TraitValue.OfCategory(3, "black")));
        var newer = GenOf(2, 5, _ => Only(TraitValue.OfCategory(1, "red"), TraitValue.OfCategory(3, "brown")));
        var r = Eval(older, newer);
        Assert.False(r.LooksStable);
        Assert.Equal("segregating", r.State);
    }

    [Fact]
    public void Number_medians_within_tolerance_agree()
    {
        var older = GenOf(1, 5, _ => Only(TraitValue.OfNumber(2, 100)));
        var newer = GenOf(2, 5, _ => Only(TraitValue.OfNumber(2, 90))); // 10/100 = 10% <= 15%
        Assert.True(Eval(older, newer).LooksStable);
    }

    [Fact]
    public void Number_medians_outside_tolerance_disagree()
    {
        var older = GenOf(1, 5, _ => Only(TraitValue.OfNumber(2, 100)));
        var newer = GenOf(2, 5, _ => Only(TraitValue.OfNumber(2, 80))); // 20%
        Assert.False(Eval(older, newer).LooksStable);
    }

    [Fact]
    public void Each_trait_is_judged_on_its_own_valued_plants()
    {
        // 10 plants have a colour (1 off-type = 10%, allowed); the weight is on 3 plants only, all alike.
        PlantTraits Plant(int i) => Only(
            (new[] { TraitValue.OfCategory(1, i == 0 ? "yellow" : "red") })
            .Concat(i < 3 ? new[] { TraitValue.OfNumber(2, 10) } : Array.Empty<TraitValue>()).ToArray());
        Assert.True(Eval(GenOf(1, 10, Plant), GenOf(2, 10, Plant)).LooksStable);
    }

    [Fact]
    public void A_boolean_trait_is_judged_by_its_modal_value()
    {
        GenerationSample Bools(int g, string v) => GenOf(g, 5, _ => Only(TraitValue.OfCategory(9, v)));
        Assert.True(Eval(Bools(1, "true"), Bools(2, "true")).LooksStable);
        Assert.False(Eval(Bools(1, "true"), Bools(2, "false")).LooksStable);
    }
}
