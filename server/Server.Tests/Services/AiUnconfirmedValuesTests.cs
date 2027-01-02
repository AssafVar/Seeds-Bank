using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Selection;

namespace SeedsBank.Server.Tests.Services;

// R-S2-1 (step 9, S2): an AI suggestion the breeder has not confirmed is not a value. Every reader of "the
// latest value" (plant list, offline bundle, stability) and the ranking ignores it, and a NEWER-dated unconfirmed
// row never hides an older confirmed one.
public class AiUnconfirmedValuesTests
{
    private static readonly DateOnly Old = new(2026, 6, 1);
    private static readonly DateOnly Newer = new(2026, 7, 1);

    private sealed class World
    {
        public TestServices S = null!;
        public string P = null!;
        public List<PlantDto> Plants = null!;
        public int PopulationId;
        public TraitDefinition Colour = null!;   // category Red / Yellow
        public TraitDefinition Weight = null!;   // number
    }

    private static async Task<World> NewAsync(int plants = 3)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.CrossAsync(p, a, b, "Roma", count: plants);
        return new World
        {
            S = s, P = p, Plants = f1.Plants.ToList(), PopulationId = f1.Plants[0].PopulationId,
            Colour = await s.AddTraitAsync(p, "Colour", TraitTypes.Category, "Red", "Yellow"),
            Weight = await s.AddTraitAsync(p, "Weight", TraitTypes.Number),
        };
    }

    // An AI-suggested row; unconfirmed unless asked.
    private static async Task<PlantObservation> AddAiAsync(World w, PlantDto plant, TraitDefinition trait, object value, DateOnly on, bool confirmed = false)
    {
        var row = new PlantObservation
        {
            ProjectId = w.P, PlantId = plant.PlantId, TraitId = trait.Id, ObservedOn = on,
            Source = ObservationSources.AiSuggested, Confirmed = confirmed, CreatedAt = DateTime.UtcNow,
        };
        if (value is string label) row.OptionId = trait.Options.Single(o => o.Label == label).Id;
        else row.NumericValue = Convert.ToDecimal(value);
        w.S.Db.PlantObservations.Add(row);
        await w.S.Db.SaveChangesAsync();
        return row;
    }

    // ---- plant list (PlantService) ----

    [Fact]
    public async Task The_plant_list_shows_no_latest_value_for_a_plant_that_only_has_an_unconfirmed_AI_value()
    {
        var w = await NewAsync();
        await AddAiAsync(w, w.Plants[0], w.Colour, "Red", Old);

        var list = await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 });

        Assert.Empty(list.Items.Single(i => i.PlantId == w.Plants[0].PlantId).Traits);
    }

    [Fact]
    public async Task The_plant_list_keeps_the_older_confirmed_value_when_a_newer_unconfirmed_AI_row_exists()
    {
        var w = await NewAsync();
        await w.S.ScoreAsync(w.P, new[] { w.Plants[0] }, w.Colour, "Red", Old);
        await AddAiAsync(w, w.Plants[0], w.Colour, "Yellow", Newer);

        var list = await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 });

        var value = Assert.Single(list.Items.Single(i => i.PlantId == w.Plants[0].PlantId).Traits);
        Assert.Equal("Red", value.OptionLabel);
        Assert.Equal(ObservationSources.Typed, value.Source);
    }

    [Fact]
    public async Task A_confirmed_AI_value_counts_as_the_latest_value()
    {
        var w = await NewAsync();
        await w.S.ScoreAsync(w.P, new[] { w.Plants[0] }, w.Colour, "Red", Old);
        await AddAiAsync(w, w.Plants[0], w.Colour, "Yellow", Newer, confirmed: true);

        var list = await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 });

        var value = Assert.Single(list.Items.Single(i => i.PlantId == w.Plants[0].PlantId).Traits);
        Assert.Equal("Yellow", value.OptionLabel);
        Assert.Equal(ObservationSources.AiSuggested, value.Source);
        Assert.True(value.Confirmed);
    }

    // ---- how many suggestions wait (the "Suggestions ready" chip) ----

    private static async Task<List<int>> PendingAsync(World w)
    {
        var list = await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 });
        return w.Plants.Select(p => list.Items.Single(i => i.PlantId == p.PlantId).PendingSuggestions).ToList();
    }

    private static async Task<TraitDefinition> AiOnAsync(World w, TraitDefinition trait, bool on = true)
    {
        trait.AiSuggest = on;
        await w.S.Db.SaveChangesAsync();
        return trait;
    }

    [Fact]
    public async Task Each_plant_says_how_many_traits_have_a_suggestion_waiting()
    {
        var w = await NewAsync();
        await AiOnAsync(w, w.Colour);
        var shape = await AiOnAsync(w, await w.S.AddTraitAsync(w.P, "Shape", TraitTypes.Category, "Round", "Oval"));
        await AddAiAsync(w, w.Plants[0], w.Colour, "Red", Old);
        await AddAiAsync(w, w.Plants[0], w.Colour, "Yellow", Newer);   // the same trait twice is one decision
        await AddAiAsync(w, w.Plants[0], shape, "Oval", Old);
        await AddAiAsync(w, w.Plants[1], shape, "Round", Old);

        Assert.Equal([2, 1, 0], await PendingAsync(w));
        Assert.Equal(2, (await w.S.Plants.GetPlantAsync(w.P, w.Plants[0].PlantId))!.PendingSuggestions);
    }

    [Fact]
    public async Task Confirmed_and_typed_values_are_not_waiting()
    {
        var w = await NewAsync();
        await AiOnAsync(w, w.Colour);
        await AddAiAsync(w, w.Plants[0], w.Colour, "Red", Old, confirmed: true);
        await w.S.ScoreAsync(w.P, new[] { w.Plants[1] }, w.Colour, "Red", Old);

        Assert.Equal([0, 0, 0], await PendingAsync(w));
    }

    [Fact]
    public async Task Suggestions_of_an_archived_trait_or_one_with_AI_off_are_not_counted_because_the_sheet_does_not_show_them()
    {
        var w = await NewAsync();
        await AiOnAsync(w, w.Colour);
        await AddAiAsync(w, w.Plants[0], w.Colour, "Red", Old);
        Assert.Equal([1, 0, 0], await PendingAsync(w));

        await AiOnAsync(w, w.Colour, on: false);
        Assert.Equal([0, 0, 0], await PendingAsync(w));

        w.Colour.IsArchived = true;
        await AiOnAsync(w, w.Colour);
        Assert.Equal([0, 0, 0], await PendingAsync(w));
    }

    // ---- offline bundle ----

    [Fact]
    public async Task The_bundle_has_no_value_for_an_unconfirmed_AI_value()
    {
        var w = await NewAsync();
        await AddAiAsync(w, w.Plants[0], w.Colour, "Red", Old);

        var bundle = (await w.S.Bundles.GetBundleAsync(w.P, w.PopulationId, 1, 500))!;

        Assert.All(bundle.Plants.Items, plant => Assert.Empty(plant.Traits));
    }

    [Fact]
    public async Task The_bundle_keeps_the_older_confirmed_value_when_a_newer_unconfirmed_AI_row_exists()
    {
        var w = await NewAsync();
        await w.S.ScoreAsync(w.P, new[] { w.Plants[0] }, w.Colour, "Red", Old);
        await AddAiAsync(w, w.Plants[0], w.Colour, "Yellow", Newer);

        var bundle = (await w.S.Bundles.GetBundleAsync(w.P, w.PopulationId, 1, 500))!;

        var value = Assert.Single(bundle.Plants.Items.Single(i => i.PlantId == w.Plants[0].PlantId).Traits);
        Assert.Equal("Red", value.OptionLabel);
    }

    // ---- stability ----

    [Fact]
    public async Task Stability_values_ignore_an_unconfirmed_AI_row_even_when_it_is_newer()
    {
        var w = await NewAsync();
        await w.S.ScoreAsync(w.P, new[] { w.Plants[0] }, w.Weight, 10, Old);
        await AddAiAsync(w, w.Plants[0], w.Weight, 99, Newer);        // newer, would win if counted
        await AddAiAsync(w, w.Plants[1], w.Weight, 77, Old);          // only an AI value: no value at all
        await AddAiAsync(w, w.Plants[2], w.Colour, "Red", Old);

        var byPopulation = await LatestValues.LoadForStabilityAsync(w.S.Db, w.P, null);

        var plants = byPopulation[w.PopulationId];
        var all = plants.SelectMany(p => p.Values).ToList();
        Assert.Equal(10d, Assert.Single(all).Number);
    }

    [Fact]
    public async Task A_lines_stability_verdict_does_not_move_when_unconfirmed_AI_values_appear_but_does_when_they_are_confirmed()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.Plants.CreateAsync(p, new CreatePlantsRequest { MotherPlantId = a.PlantId, FatherPlantId = b.PlantId, NewLineName = "Roma A", Count = 3 });
        var colour = await s.AddTraitAsync(p, "Fruit colour", TraitTypes.Category, "red", "yellow");
        await s.ScoreAsync(p, f1.Plants, colour, "red");
        var f2 = await s.Plants.CreateAsync(p, new CreatePlantsRequest { MotherPlantId = f1.Plants[0].PlantId, FatherPlantId = f1.Plants[1].PlantId, Count = 3 });
        await s.ScoreAsync(p, f2.Plants, colour, "red");
        string Verdict(LineDto? l) => JsonSerializer.Serialize(new { l!.StabilityState, l.Stability, l.LooksStable });
        var before = Verdict(await s.Lines.GetLineAsync(p, f1.Line.Id));

        var ai = new List<PlantObservation>();
        foreach (var plant in f2.Plants)
        {
            var row = new PlantObservation
            {
                ProjectId = p, PlantId = plant.PlantId, TraitId = colour.Id, OptionId = colour.Options.Single(o => o.Label == "yellow").Id,
                ObservedOn = Newer, Source = ObservationSources.AiSuggested, Confirmed = false, CreatedAt = DateTime.UtcNow,
            };
            s.Db.PlantObservations.Add(row);
            ai.Add(row);
        }
        await s.Db.SaveChangesAsync();

        Assert.Equal(before, Verdict(await s.Lines.GetLineAsync(p, f1.Line.Id)));

        foreach (var row in ai) row.Confirmed = true;
        await s.Db.SaveChangesAsync();
        Assert.NotEqual(before, Verdict(await s.Lines.GetLineAsync(p, f1.Line.Id)));
    }

    // ---- ranking (AC-8) ----

    [Fact]
    public async Task Ranking_ignores_a_plant_that_only_has_an_AI_value()
    {
        var w = await NewAsync(3);
        var (a, b, c) = (w.Plants[0], w.Plants[1], w.Plants[2]);
        await w.S.Traits.UpdateAsync(w.P, w.Weight.Id, new UpdateTraitRequest { Name = "Weight", Direction = "higher" });
        await w.S.Traits.SetTargetAsync(w.P, w.Weight.Id, new TraitTargetRequest { Weight = 3 });
        await w.S.ScoreAsync(w.P, new[] { b }, w.Weight, 20, Old);
        await AddAiAsync(w, a, w.Weight, 999, Old);               // only an AI value (unconfirmed)

        var r = (await w.S.Selection.GetRankingAsync(w.P, w.PopulationId, new RankingQuery(1, 50, null, null, null)))!;

        var ranked = r.Items.Items;
        Assert.Equal(b.PlantId, ranked[0].PlantId);
        // a is treated exactly like c, which has no value at all.
        var (sa, sc) = (ranked.Single(i => i.PlantId == a.PlantId), ranked.Single(i => i.PlantId == c.PlantId));
        Assert.Equal(sc.Score, sa.Score);
        Assert.Equal(sc.Incomplete, sa.Incomplete);
        Assert.True(sa.Incomplete);
    }
}
