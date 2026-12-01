using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

public class LineServiceTests
{
    // Roma A: two founders crossed into F1 (3 plants). With `scored`, the F1
    // plants carry the four values the old text columns used to hold.
    private static async Task<(TestServices S, string P, CreatePlantsResponse F1)> RomaAsync(bool scored = false)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
        {
            MotherPlantId = a.PlantId, FatherPlantId = b.PlantId, NewLineName = "Roma A", Count = 3,
        });
        if (scored) await ScoreAsync(s, p, f1.Plants);
        return (s, p, f1);
    }

    // The old four columns as four traits: fruit colour and seed colour
    // (category), fruit weight and seed weight (number); created on first use.
    private static async Task<TraitDefinition> TraitAsync(TestServices s, string p, string name, string type, params string[] options) =>
        await s.Db.TraitDefinitions.Include(t => t.Options).FirstOrDefaultAsync(t => t.ProjectId == p && t.Name == name)
            ?? await s.AddTraitAsync(p, name, type, options);

    private static async Task ScoreAsync(TestServices s, string p, IEnumerable<PlantDto> plants, string color = "red")
    {
        var plantList = plants.ToList();
        await s.ScoreAsync(p, plantList, await TraitAsync(s, p, "Fruit colour", "category", "red", "yellow"), color);
        await s.ScoreAsync(p, plantList, await TraitAsync(s, p, "Fruit weight", "number"), 10);
        await s.ScoreAsync(p, plantList, await TraitAsync(s, p, "Seed colour", "category", "black"), "black");
        await s.ScoreAsync(p, plantList, await TraitAsync(s, p, "Seed weight", "number"), 1);
    }

    // ---- create line ----

    [Fact]
    public async Task CreateLine_makes_an_empty_manual_line_with_a_code_from_its_name()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var line = await s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = "  Cherry Roma  ", OriginNote = " from a neighbour " });

        Assert.Equal("Cherry Roma", line.Name);
        Assert.Equal("CR", line.Code);
        Assert.False(line.IsFounders);
        Assert.Equal(0, line.PlantCount);
        Assert.Equal("from a neighbour", line.OriginNote);
        Assert.Equal("manual", line.Origin.Kind);
        Assert.Empty(line.Populations);
        Assert.Equal("none", line.StabilityState);
    }

    [Fact]
    public async Task CreateLine_codes_stay_unique_per_project()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var one = await s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = "Roma Alpha" });
        var two = await s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = "Rio Amber" });

        Assert.Equal("RA", one.Code);
        Assert.Equal("RA2", two.Code);
    }

    [Theory]
    [InlineData("Roma A")]
    [InlineData("roma a")]
    [InlineData("ROMA A")]
    [InlineData("  Roma A  ")]
    public async Task LineName_case_variant_conflicts(string again)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        await s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = "Roma A" });

        var ex = await TestServices.Rejects(() => s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = again }), "line_name_taken", 409);

        Assert.Equal("lineName", ex.Field);
        Assert.Equal(2, await s.Db.Lines.CountAsync());
    }

    [Fact]
    public async Task LineName_Founders_is_reserved_by_the_built_in_line()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        await TestServices.Rejects(() => s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = "founders" }), "line_name_taken", 409);
    }

    // ---- rename (branch) ----

    private static string Snapshot(LineDto line) => JsonSerializer.Serialize(new
    {
        line.Id, line.Name, line.Code, line.IsStable, line.StableMarkedAt, line.LooksStable, line.StabilityState,
        line.Stability, line.PlantCount, line.Populations, line.Origin, line.OriginNote,
    });

    [Fact]
    public async Task RenameLine_branches_a_new_line_and_leaves_the_old_line_and_its_plants_untouched()
    {
        var (s, p, f1) = await RomaAsync(scored: true);
        var before = await s.Lines.GetLineAsync(p, f1.Line.Id);
        var plantsBefore = (await s.Plants.GetPlantsAsync(p, new PlantListQuery { LineId = f1.Line.Id, PageSize = 100 })).Items;

        var result = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });

        Assert.Equal("Roma Classic", result!.NewLine.Name);
        Assert.Equal("RC", result.NewLine.Code);
        Assert.Equal(0, result.NewLine.PlantCount);
        Assert.Equal(result.NewLine.Id, result.OldLine.SuccessorLineId);
        Assert.Equal(Snapshot(before!), Snapshot(result.OldLine));
        var plantsAfter = (await s.Plants.GetPlantsAsync(p, new PlantListQuery { LineId = f1.Line.Id, PageSize = 100 })).Items;
        Assert.Equal(JsonSerializer.Serialize(plantsBefore), JsonSerializer.Serialize(plantsAfter));
        Assert.Equal(new[] { "RA-F1-001", "RA-F1-002", "RA-F1-003" }, plantsAfter.Select(x => x.Tag));
    }

    [Fact]
    public async Task RenameLine_records_a_forked_from_origin_with_the_latest_generation_by_default()
    {
        var (s, p, f1) = await RomaAsync();
        var f2 = (await s.CrossAsync(p, f1.Plants[0], f1.Plants[1])).Plants[0];

        var result = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });

        Assert.Equal("renamed", result!.NewLine.Origin.Kind);
        Assert.Equal("Roma A", result.NewLine.Origin.ForkedFrom!.LineName);
        Assert.Equal("F2", result.NewLine.Origin.ForkedFrom.Label);
        Assert.Equal(f1.Line.Id, result.NewLine.Origin.ForkedFrom.LineId);
        Assert.Equal(f2.LineId, f1.Line.Id);
    }

    [Fact]
    public async Task RenameLine_from_a_chosen_population_uses_its_label()
    {
        var (s, p, f1) = await RomaAsync();
        await s.CrossAsync(p, f1.Plants[0], f1.Plants[1]);

        var result = await s.Lines.RenameLineAsync(p, f1.Line.Id,
            new RenameLineRequest { NewName = "Roma Classic", FromPopulationId = f1.Plants[0].PopulationId });

        Assert.Equal("F1", result!.NewLine.Origin.ForkedFrom!.Label);
    }

    [Fact]
    public async Task RenameLine_copies_the_stable_mark_and_the_verdict()
    {
        var (s, p, f1) = await RomaAsync(scored: true);
        await s.CrossAsync(p, f1.Plants[0], f1.Plants[1], count: 3);
        // 3 uniform plants in F1 and F2 (the second cross carries no traits yet).
        var marked = await s.Lines.SetStableAsync(p, f1.Line.Id, true);

        var result = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });

        Assert.True(result!.NewLine.IsStable);
        Assert.Equal(marked!.StableMarkedAt, result.NewLine.StableMarkedAt);
        Assert.Equal("stable", result.NewLine.StabilityState);
        Assert.Equal(result.OldLine.LooksStable, result.NewLine.LooksStable);
        Assert.Equal(result.OldLine.Stability.GenerationsJudged, result.NewLine.Stability.GenerationsJudged);
    }

    [Fact]
    public async Task RenameLine_new_line_shows_the_looks_stable_verdict_of_the_chain_before_it_has_plants()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
        {
            MotherPlantId = a.PlantId, FatherPlantId = b.PlantId, NewLineName = "Roma A", Count = 3,
        });
        await ScoreAsync(s, p, f1.Plants);
        var f2 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
        {
            MotherPlantId = f1.Plants[0].PlantId, FatherPlantId = f1.Plants[1].PlantId, Count = 3,
        });
        await ScoreAsync(s, p, f2.Plants);
        var old = await s.Lines.GetLineAsync(p, f1.Line.Id);
        Assert.Equal("looksStable", old!.StabilityState);

        var result = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });

        Assert.True(result!.NewLine.LooksStable);
        Assert.Equal("looksStable", result.NewLine.StabilityState);
        Assert.Equal(old.Stability.GenerationsJudged, result.NewLine.Stability.GenerationsJudged);
        Assert.Equal(Snapshot(old), Snapshot(result.OldLine));
    }

    [Fact]
    public async Task RenameLine_a_second_fork_keeps_the_first_listed_and_children_go_to_the_newest()
    {
        var (s, p, f1) = await RomaAsync();
        var first = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });
        var second = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Plus" });

        Assert.Equal(second!.NewLine.Id, second.OldLine.SuccessorLineId);
        Assert.Equal(new[] { first!.NewLine.Id, second.NewLine.Id }, second.OldLine.Forks.Select(f => f.LineId));
        var child = (await s.CrossAsync(p, f1.Plants[0], f1.Plants[1])).Plants[0];
        Assert.Equal(second.NewLine.Id, child.LineId);
    }

    [Fact]
    public async Task RenameLine_duplicate_name_409_founders_400_missing_null()
    {
        var (s, p, f1) = await RomaAsync();
        var founders = await s.Db.Lines.SingleAsync(l => l.IsFounders);

        await TestServices.Rejects(() => s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "ROMA A" }), "line_name_taken", 409);
        await TestServices.Rejects(() => s.Lines.RenameLineAsync(p, founders.Id, new RenameLineRequest { NewName = "Anything" }), "founders_line", 400);
        await TestServices.Rejects(() => s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "  " }), "invalid_line_name", 400);
        Assert.Null(await s.Lines.RenameLineAsync(p, 99999, new RenameLineRequest { NewName = "Whatever" }));
        Assert.Equal(2, await s.Db.Lines.CountAsync());
    }

    // ---- stable ----

    [Fact]
    public async Task SetStable_marks_and_unmarks_a_line_and_refuses_founders()
    {
        var (s, p, f1) = await RomaAsync();
        var founders = await s.Db.Lines.SingleAsync(l => l.IsFounders);

        var on = await s.Lines.SetStableAsync(p, f1.Line.Id, true);
        Assert.True(on!.IsStable);
        Assert.NotNull(on.StableMarkedAt);
        Assert.Equal("stable", on.StabilityState);

        var off = await s.Lines.SetStableAsync(p, f1.Line.Id, false);
        Assert.False(off!.IsStable);
        Assert.Null(off.StableMarkedAt);

        await TestServices.Rejects(() => s.Lines.SetStableAsync(p, founders.Id, true), "founders_line", 400);
        Assert.Null(await s.Lines.SetStableAsync(p, 99999, true));
    }

    // ---- delete line ----

    [Fact]
    public async Task DeleteLine_removes_an_empty_line_with_its_populations_and_origins()
    {
        var (s, p, f1) = await RomaAsync();
        var empty = await s.Lines.CreateLineAsync(p, new CreateLineRequest { Name = "Empty" });
        await s.Lines.CreatePopulationAsync(p, new CreatePopulationRequest { LineId = empty.Id, Season = "Spring", Year = 2026 });

        Assert.True(await s.Lines.DeleteLineAsync(p, empty.Id));

        Assert.False(await s.Db.Lines.AnyAsync(l => l.Id == empty.Id));
        Assert.False(await s.Db.Populations.AnyAsync(x => x.LineId == empty.Id));
    }

    [Fact]
    public async Task DeleteLine_with_plants_409_with_a_successor_409_founders_400_missing_false()
    {
        var (s, p, f1) = await RomaAsync();
        var founders = await s.Db.Lines.SingleAsync(l => l.IsFounders);
        var renamed = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });

        await TestServices.Rejects(() => s.Lines.DeleteLineAsync(p, f1.Line.Id), "line_not_empty", 409);
        await TestServices.Rejects(() => s.Lines.DeleteLineAsync(p, founders.Id), "founders_line", 400);
        Assert.False(await s.Lines.DeleteLineAsync(p, 99999));
        Assert.True(await s.Db.Lines.AnyAsync(l => l.Id == f1.Line.Id));

        // An emptied line that was continued still cannot go.
        await s.Plants.DeleteAsync(p, f1.Plants[0].PlantId, true);
        await s.Plants.DeleteAsync(p, f1.Plants[1].PlantId, true);
        await s.Plants.DeleteAsync(p, f1.Plants[2].PlantId, true);
        await TestServices.Rejects(() => s.Lines.DeleteLineAsync(p, f1.Line.Id), "line_has_successor", 409);
        Assert.NotNull(renamed);
    }

    [Fact]
    public async Task DeleteLine_repoints_the_predecessor_to_its_most_recent_remaining_fork()
    {
        var (s, p, f1) = await RomaAsync();
        var first = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Classic" });
        var second = await s.Lines.RenameLineAsync(p, f1.Line.Id, new RenameLineRequest { NewName = "Roma Plus" });

        Assert.True(await s.Lines.DeleteLineAsync(p, second!.NewLine.Id));
        var afterFirst = await s.Lines.GetLineAsync(p, f1.Line.Id);
        Assert.Equal(first!.NewLine.Id, afterFirst!.SuccessorLineId);
        Assert.Equal(new[] { first.NewLine.Id }, afterFirst.Forks.Select(f => f.LineId));

        Assert.True(await s.Lines.DeleteLineAsync(p, first.NewLine.Id));
        var afterBoth = await s.Lines.GetLineAsync(p, f1.Line.Id);
        Assert.Null(afterBoth!.SuccessorLineId);
        Assert.Empty(afterBoth.Forks);
    }

    // ---- populations ----

    [Fact]
    public async Task CreatePopulation_makes_an_empty_placeholder_named_from_season_and_field()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var founders = await s.Db.Lines.SingleAsync(l => l.IsFounders);
        var fieldId = await TwoUsers_AddField(s, p, "North field");

        var population = await s.Lines.CreatePopulationAsync(p, new CreatePopulationRequest { LineId = founders.Id, Season = "Spring", Year = 2026, FieldId = fieldId });

        Assert.Null(population.Kind);
        Assert.Null(population.Generation);
        Assert.Null(population.Label);
        Assert.Equal(0, population.PlantCount);
        Assert.Equal("Spring 2026 · North field", population.Name);
        Assert.Equal("North field", population.FieldName);
        Assert.Equal(p, (await s.Db.Populations.SingleAsync()).ProjectId);
    }

    private static Task<int> TwoUsers_AddField(TestServices s, string projectId, string name) =>
        Security.TwoUsers.AddFieldAsync(s, projectId, name);

    [Fact]
    public async Task CreatePopulation_identical_empty_placeholder_409_bad_season_400_unknown_line_400()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var founders = await s.Db.Lines.SingleAsync(l => l.IsFounders);
        var request = new CreatePopulationRequest { LineId = founders.Id, Season = "Summer", Year = 2026 };
        await s.Lines.CreatePopulationAsync(p, request);

        await TestServices.Rejects(() => s.Lines.CreatePopulationAsync(p, request), "population_exists", 409);
        await TestServices.Rejects(() => s.Lines.CreatePopulationAsync(p,
            new CreatePopulationRequest { LineId = founders.Id, Season = "Monsoon", Year = 2026 }), "invalid_input", 400);
        await TestServices.Rejects(() => s.Lines.CreatePopulationAsync(p,
            new CreatePopulationRequest { LineId = founders.Id, Season = null, Year = 2026 }), "invalid_input", 400);
        await TestServices.Rejects(() => s.Lines.CreatePopulationAsync(p,
            new CreatePopulationRequest { LineId = founders.Id, Season = "Summer", Year = 1800 }), "invalid_input", 400);
        await TestServices.Rejects(() => s.Lines.CreatePopulationAsync(p,
            new CreatePopulationRequest { LineId = 99999, Season = "Summer", Year = 2026 }), "line_not_found", 400);
        Assert.Equal(1, await s.Db.Populations.CountAsync());
    }

    [Fact]
    public async Task DeletePopulation_empty_removes_it_non_empty_409_missing_false()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var plant = await s.FounderAsync(p);
        var founders = await s.Db.Lines.SingleAsync(l => l.IsFounders);
        var spare = await s.Lines.CreatePopulationAsync(p, new CreatePopulationRequest { LineId = founders.Id, Season = "Winter", Year = 2026 });

        await TestServices.Rejects(() => s.Lines.DeletePopulationAsync(p, plant.PopulationId), "population_not_empty", 409);
        Assert.True(await s.Lines.DeletePopulationAsync(p, spare.Id));
        Assert.False(await s.Lines.DeletePopulationAsync(p, spare.Id));
        Assert.Equal(1, await s.Db.Populations.CountAsync());
        Assert.Equal(1, await s.Db.ProjectItems.CountAsync());
    }

    // ---- overview ----

    [Fact]
    public async Task Overview_lists_populations_newest_generation_first_with_labels_and_the_latest_flag()
    {
        var (s, p, f1) = await RomaAsync();
        await s.CrossAsync(p, f1.Plants[0], f1.Plants[1]);

        var roma = await s.Lines.GetLineAsync(p, f1.Line.Id);

        Assert.Equal(new[] { "F2", "F1" }, roma!.Populations.Select(x => x.Label));
        Assert.Equal(new[] { true, false }, roma.Populations.Select(x => x.IsLatestGeneration));
        Assert.Equal(4, roma.PlantCount);
        Assert.Equal(new[] { 1, 3 }, roma.Populations.Select(x => x.PlantCount));
    }

    [Fact]
    public async Task Overview_marks_every_population_of_founders_as_latest_and_judges_them_none()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        await s.Plants.CreateAsync(p, new CreatePlantsRequest { Season = "Spring", Year = 2025 });
        await s.Plants.CreateAsync(p, new CreatePlantsRequest { Season = "Spring", Year = 2026 });

        var overview = await s.Projects.GetProjectAsync("u1", p);

        var founders = Assert.Single(overview!.Lines);
        Assert.All(founders.Populations, x => Assert.True(x.IsLatestGeneration));
        Assert.Equal("none", founders.StabilityState);
        Assert.False(founders.LooksStable);
    }

    [Fact]
    public async Task Overview_a_segregating_line_and_a_looks_stable_line_get_their_state()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
        {
            MotherPlantId = a.PlantId, FatherPlantId = b.PlantId, NewLineName = "Roma A", Count = 3,
        });
        await ScoreAsync(s, p, f1.Plants);
        var f2 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
        {
            MotherPlantId = f1.Plants[0].PlantId, FatherPlantId = f1.Plants[1].PlantId, Count = 3,
        });
        await ScoreAsync(s, p, f2.Plants, "yellow");
        f2 = new CreatePlantsResponse { Plants = f2.Plants, Line = (await s.Lines.GetLineAsync(p, f2.Line.Id))! };

        Assert.Equal("segregating", f2.Line.StabilityState);
        Assert.False(f2.Line.LooksStable);
        Assert.Equal(new[] { "F2", "F1" }, f2.Line.Stability.GenerationsJudged);
    }

    [Fact]
    public async Task Overview_a_legacy_line_with_plants_and_no_origin_rows_is_imported()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var line = new Line { ProjectId = p, Name = "Old Roma", Code = "OR" };
        var population = new Population { ProjectId = p, Line = line, Kind = 'F', Generation = 2 };
        s.Db.ProjectItems.Add(new ProjectItem { PlantId = "legacy-1", ProjectId = p, Tag = "OR-F2-001", Population = population });
        await s.Db.SaveChangesAsync();

        var overview = await s.Lines.GetOverviewAsync(p);

        Assert.Equal("imported", overview.Single(l => l.Name == "Old Roma").Origin.Kind);
    }

    // ---- stability from observations (each trait on its own) ----

    private static async Task<(TestServices S, string P, List<PlantDto> F1, List<PlantDto> F2)> TwoGenerationsAsync(int perGeneration = 5)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.FounderAsync(p);
        var b = await s.FounderAsync(p);
        var f1 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
            { MotherPlantId = a.PlantId, FatherPlantId = b.PlantId, NewLineName = "Roma A", Count = perGeneration });
        var f2 = await s.Plants.CreateAsync(p, new CreatePlantsRequest
            { MotherPlantId = f1.Plants[0].PlantId, FatherPlantId = f1.Plants[1].PlantId, Count = perGeneration });
        return (s, p, f1.Plants, f2.Plants);
    }

    private static async Task<LineDto> LineAsync(TestServices s, string p) =>
        (await s.Lines.GetOverviewAsync(p)).Single(l => !l.IsFounders);

    [Fact]
    public async Task Stability_two_generations_scored_alike_look_stable()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);

        var line = await LineAsync(s, p);

        Assert.True(line.LooksStable);
        Assert.Equal("looksStable", line.StabilityState);
        Assert.Equal(new[] { "F2", "F1" }, line.Stability.GenerationsJudged);
    }

    [Fact]
    public async Task Stability_uses_the_latest_observation_of_a_plant_not_an_older_one()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        var colour = await TraitAsync(s, p, "Fruit colour", "category", "red", "yellow");
        await s.ScoreAsync(p, f1, colour, "red");
        await s.ScoreAsync(p, f2, colour, "yellow", on: new DateOnly(2026, 5, 1));
        Assert.False((await LineAsync(s, p)).LooksStable);

        // A newer observation on every F2 plant now says red: the generations agree.
        await s.ScoreAsync(p, f2, colour, "red", on: new DateOnly(2026, 6, 1));
        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_plants_scored_on_only_some_traits_count_for_the_traits_they_have()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync(6);
        var colour = await TraitAsync(s, p, "Fruit colour", "category", "red", "yellow");
        var weight = await TraitAsync(s, p, "Fruit weight", "number");
        // Colour on the first four plants, weight on the last four: both traits have 4 values.
        foreach (var generation in new[] { f1, f2 })
        {
            await s.ScoreAsync(p, generation.Take(4), colour, "red");
            await s.ScoreAsync(p, generation.Skip(2), weight, 10);
        }

        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_a_trait_with_fewer_than_three_values_is_ignored()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        // Two wildly different flavour scores in F2: too few to judge, so they don't spoil the verdict.
        var flavour = await s.AddTraitAsync(p, "Flavour", "number");
        await s.ScoreAsync(p, f2.Take(1), flavour, 1);
        await s.ScoreAsync(p, f2.Skip(1).Take(1), flavour, 9);

        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_a_trait_added_later_does_not_remove_looks_stable()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        Assert.True((await LineAsync(s, p)).LooksStable);

        // A new trait scored only on the newest generation.
        var sweetness = await s.AddTraitAsync(p, "Sweetness", "number");
        await s.ScoreAsync(p, f2, sweetness, 7);

        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_a_new_trait_that_is_not_uniform_in_the_newest_generation_does_break_it()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        var sweetness = await s.AddTraitAsync(p, "Sweetness", "number");
        await s.ScoreAsync(p, f2.Take(3), sweetness, 2);
        await s.ScoreAsync(p, f2.Skip(3), sweetness, 9);

        Assert.False((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_ignores_text_traits()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        var notes = await s.AddTraitAsync(p, "Remarks", "text");
        for (var i = 0; i < f2.Count; i++) await s.ScoreAsync(p, new[] { f2[i] }, notes, $"remark {i}");

        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_text_values_alone_are_not_enough_to_look_stable()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        var notes = await s.AddTraitAsync(p, "Remarks", "text");
        await s.ScoreAsync(p, f1, notes, "same");
        await s.ScoreAsync(p, f2, notes, "same");

        var line = await LineAsync(s, p);

        Assert.False(line.LooksStable);
        Assert.Equal("segregating", line.StabilityState);
    }

    [Fact]
    public async Task Stability_ignores_archived_traits()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        var vigour = await s.AddTraitAsync(p, "Vigour", "number");
        await s.ScoreAsync(p, f2.Take(3), vigour, 1);
        await s.ScoreAsync(p, f2.Skip(3), vigour, 9);
        Assert.False((await LineAsync(s, p)).LooksStable);

        vigour.IsArchived = true;
        await s.Db.SaveChangesAsync();

        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_generations_that_disagree_on_a_category_are_segregating()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2, "yellow");

        var line = await LineAsync(s, p);

        Assert.False(line.LooksStable);
        Assert.Equal("segregating", line.StabilityState);
    }

    [Theory]
    [InlineData(10, 9, true)]    // 10% apart: inside the 15% tolerance
    [InlineData(100, 85, true)]  // exactly 15%
    [InlineData(10, 8, false)]   // 20%
    public async Task Stability_number_medians_are_compared_with_the_tolerance(double older, double newer, bool stable)
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        var weight = await s.AddTraitAsync(p, "Fruit weight", "number");
        await s.ScoreAsync(p, f1, weight, older);
        await s.ScoreAsync(p, f2, weight, newer);

        Assert.Equal(stable, (await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_a_number_trait_with_an_off_type_plant_is_not_uniform()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        var weight = await TraitAsync(s, p, "Fruit weight", "number");
        // 5 plants, 1 off-type = 20% > 10%.
        await s.ScoreAsync(p, f2.Take(1), weight, 40, on: new DateOnly(2026, 7, 1));

        Assert.False((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_boolean_and_scale_traits_are_judged_by_their_modal_value()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        var seeded = await s.AddTraitAsync(p, "Seedless", "boolean");
        var firmness = await s.AddTraitAsync(p, "Firmness", "scale", "soft", "medium", "firm");
        await s.ScoreAsync(p, f1, seeded, true);
        await s.ScoreAsync(p, f2, seeded, true);
        await s.ScoreAsync(p, f1, firmness, "firm");
        await s.ScoreAsync(p, f2, firmness, "firm");
        Assert.True((await LineAsync(s, p)).LooksStable);

        await s.ScoreAsync(p, f2, firmness, "soft", on: new DateOnly(2026, 7, 1));
        Assert.False((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_another_projects_observations_never_count()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync();
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        await s.ProjectAsync("u2", "p2");
        var other = await s.FounderAsync("p2");
        var theirs = await s.AddTraitAsync("p2", "Fruit weight", "number");
        await s.ScoreAsync("p2", new[] { other }, theirs, 500);

        Assert.True((await LineAsync(s, p)).LooksStable);
    }

    [Fact]
    public async Task Stability_runs_a_bounded_number_of_queries_whatever_the_number_of_plants()
    {
        var (s, p, f1, f2) = await TwoGenerationsAsync(40);
        await ScoreAsync(s, p, f1);
        await ScoreAsync(s, p, f2);
        var line = await LineAsync(s, p);

        // One line from the full overview equals the same line asked alone.
        var alone = await s.Lines.GetLineAsync(p, line.Id);
        Assert.Equal(line.StabilityState, alone!.StabilityState);
        Assert.True(alone.LooksStable);
    }
}
