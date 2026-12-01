using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

public class TraitServiceTests
{
    private static CreateTraitRequest Number(string name = "Fruit weight", string? unit = "g", decimal? min = null, decimal? max = null) =>
        new() { Name = name, Type = "number", Unit = unit, Min = min, Max = max };

    private static CreateTraitRequest Scale(string name = "Vigour", params string[] levels) =>
        new() { Name = name, Type = "scale", Options = (levels.Length == 0 ? new[] { "Low", "Medium", "High" } : levels).ToList() };

    private static CreateTraitRequest Category(string name = "Fruit colour", params string[] options) =>
        new() { Name = name, Type = "category", Options = (options.Length == 0 ? new[] { "Red", "Yellow" } : options).ToList() };

    // ---- create ----

    [Fact]
    public async Task Create_number_trait_returns_201_shape_with_defaults()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var trait = await s.Traits.CreateAsync(p, Number(min: 0, max: 5000));

        Assert.True(trait.Id > 0);
        Assert.Equal("Fruit weight", trait.Name);
        Assert.Equal("number", trait.Type);
        Assert.Equal("g", trait.Unit);
        Assert.Equal(0m, trait.Min);
        Assert.Equal(5000m, trait.Max);
        Assert.Null(trait.Direction);
        Assert.Equal(10, trait.DisplayOrder);
        Assert.False(trait.Archived);
        Assert.Empty(trait.Options);
        Assert.Equal(0, trait.ObservationCount);
    }

    [Fact]
    public async Task Create_default_display_order_is_after_the_last_trait()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var first = await s.Traits.CreateAsync(p, Number("A"));
        var second = await s.Traits.CreateAsync(p, Number("B"));
        var explicitOrder = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "C", Type = "text", DisplayOrder = 3 });
        var after = await s.Traits.CreateAsync(p, Number("D"));

        Assert.Equal(new[] { 10, 20, 3, 30 }, new[] { first.DisplayOrder, second.DisplayOrder, explicitOrder.DisplayOrder, after.DisplayOrder });
    }

    [Fact]
    public async Task Create_scale_and_category_traits_keep_their_options_in_order()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var scale = await s.Traits.CreateAsync(p, Scale());
        var category = await s.Traits.CreateAsync(p, Category());

        Assert.Equal(new[] { "Low", "Medium", "High" }, scale.Options.Select(o => o.Label));
        Assert.Equal(new[] { 1, 2, 3 }, scale.Options.Select(o => o.Position));
        Assert.Equal(new[] { "Red", "Yellow" }, category.Options.Select(o => o.Label));
    }

    [Fact]
    public async Task Create_boolean_and_text_traits_and_a_direction()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var boolean = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Resistant", Type = "boolean", Direction = "higher" });
        var text = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Remarks", Type = "text" });

        Assert.Equal("higher", boolean.Direction);
        Assert.Equal("text", text.Type);
    }

    [Theory]
    [InlineData("", "number", "name")]
    [InlineData("   ", "number", "name")]
    [InlineData("Bad​name", "number", "name")]
    [InlineData("Weight", "integer", "type")]
    [InlineData("Weight", "NUMBER", "type")]
    [InlineData("Weight", "", "type")]
    public async Task Create_rejects_a_bad_name_or_type_with_400(string name, string type, string field)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var ex = await TestServices.Rejects(() => s.Traits.CreateAsync(p, new CreateTraitRequest { Name = name, Type = type }), PedigreeCodes.InvalidInput, 400);

        Assert.Equal(field, ex.Field);
    }

    [Fact]
    public async Task Create_rejects_a_name_over_100_characters()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Number(new string('n', 101))), PedigreeCodes.InvalidInput, 400);
        await s.Traits.CreateAsync(p, Number(new string('n', 100)));
    }

    [Theory]
    [InlineData("text", "g", null, null, null, "unit")]
    [InlineData("scale", null, 1, null, null, "min")]
    [InlineData("category", null, null, 5, null, "max")]
    [InlineData("boolean", null, 0, 1, null, "min")]
    [InlineData("category", null, null, null, "higher", "direction")]
    [InlineData("text", null, null, null, "lower", "direction")]
    [InlineData("number", null, 10, 1, null, "min")]
    [InlineData("number", null, null, null, "up", "direction")]
    [InlineData("number", null, int.MaxValue, null, null, "min")]
    public async Task Create_rejects_fields_the_type_does_not_have(string type, string? unit, int? min, int? max, string? direction, string field)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var request = new CreateTraitRequest
        {
            Name = "T", Type = type, Unit = unit, Min = type == "number" && min == int.MaxValue ? 1e13m : min, Max = max, Direction = direction,
            Options = type is "scale" ? new List<string> { "a", "b" } : type is "category" ? new List<string> { "a" } : null,
        };

        var ex = await TestServices.Rejects(() => s.Traits.CreateAsync(p, request), PedigreeCodes.InvalidInput, 400);

        Assert.Equal(field, ex.Field);
        Assert.Empty(await s.Db.TraitDefinitions.ToListAsync());
    }

    [Theory]
    [InlineData("scale", 0)]
    [InlineData("scale", 1)]
    [InlineData("category", 0)]
    public async Task Create_rejects_too_few_options(string type, int count)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        var ex = await TestServices.Rejects(() => s.Traits.CreateAsync(p,
            new CreateTraitRequest { Name = "T", Type = type, Options = Enumerable.Range(0, count).Select(i => $"o{i}").ToList() }),
            PedigreeCodes.InvalidInput, 400);

        Assert.Equal("options", ex.Field);
    }

    [Theory]
    [InlineData("number")]
    [InlineData("text")]
    [InlineData("boolean")]
    public async Task Create_rejects_options_on_a_type_without_them(string type)
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        await TestServices.Rejects(() => s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "T", Type = type, Options = new List<string> { "a" } }),
            PedigreeCodes.InvalidInput, 400);
    }

    [Fact]
    public async Task Create_rejects_duplicate_blank_long_or_too_many_options()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Category("A", "Red", "red")), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Category("B", "Red", " ")), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Category("C", new string('x', 101))), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Category("D", Enumerable.Range(0, 31).Select(i => $"o{i}").ToArray())), PedigreeCodes.InvalidInput, 400);
        await s.Traits.CreateAsync(p, Category("E", Enumerable.Range(0, 30).Select(i => $"o{i}").ToArray()));
    }

    [Fact]
    public async Task Create_names_are_unique_per_project_ignoring_case_archived_included()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var first = await s.Traits.CreateAsync(p, Number("Fruit weight"));

        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Number("fruit WEIGHT")), PedigreeCodes.NameTaken, 409);

        await s.Traits.UpdateAsync(p, first.Id, new UpdateTraitRequest { Name = "Fruit weight", Unit = "g", Archived = true });
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Number("Fruit weight")), PedigreeCodes.NameTaken, 409);

        // The same name in another project is fine.
        await s.ProjectAsync("u1", "p2");
        await s.Traits.CreateAsync("p2", Number("Fruit weight"));
    }

    [Fact]
    public async Task Create_is_capped_at_100_traits_per_project()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        for (var i = 0; i < 100; i++) await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = $"T{i}", Type = "text" });

        await TestServices.Rejects(() => s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "One too many", Type = "text" }), PedigreeCodes.TooManyTraits, 400);

        await s.ProjectAsync("u1", "p2");
        await s.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Other project", Type = "text" });
    }

    [Fact]
    public async Task Create_moves_the_projects_last_update()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var before = (await s.Db.Projects.AsNoTracking().SingleAsync(x => x.ProjectId == p)).LastUpdate;
        await Task.Delay(5);

        await s.Traits.CreateAsync(p, Number());

        Assert.True((await s.Db.Projects.AsNoTracking().SingleAsync(x => x.ProjectId == p)).LastUpdate > before);
    }

    // ---- read ----

    [Fact]
    public async Task Get_and_list_scope_by_project_and_hide_archived_by_default()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        await s.ProjectAsync("u1", "p2");
        var a = await s.Traits.CreateAsync(p, Number("A"));
        var b = await s.Traits.CreateAsync(p, Number("B"));
        var other = await s.Traits.CreateAsync("p2", Number("Other"));
        await s.Traits.UpdateAsync(p, b.Id, new UpdateTraitRequest { Name = "B", Unit = "g", Archived = true });

        Assert.Equal(new[] { "A" }, (await s.Traits.GetTraitsAsync(p, false)).Select(t => t.Name));
        Assert.Equal(new[] { "A", "B" }, (await s.Traits.GetTraitsAsync(p, true)).Select(t => t.Name));
        Assert.NotNull(await s.Traits.GetTraitAsync(p, a.Id));
        Assert.Null(await s.Traits.GetTraitAsync(p, other.Id));
        Assert.Null(await s.Traits.GetTraitAsync(p, 99999));
    }

    [Fact]
    public async Task List_orders_by_display_order_and_counts_observations()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var plant = await s.FounderAsync(p);
        var late = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Late", Type = "text", DisplayOrder = 50 });
        var early = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Early", Type = "text", DisplayOrder = 5 });
        await s.Observations.CreateAsync(p, plant.PlantId, new CreateObservationsRequest
        {
            Items = new() { Obs.Text(early.Id, "a"), Obs.Text(early.Id, "b"), Obs.Text(late.Id, "c") },
        });

        var list = await s.Traits.GetTraitsAsync(p, false);

        Assert.Equal(new[] { "Early", "Late" }, list.Select(t => t.Name));
        Assert.Equal(new[] { 2, 1 }, list.Select(t => t.ObservationCount));
    }

    // ---- update ----

    [Fact]
    public async Task Update_changes_fields_keeps_the_type_and_ignores_nothing_else()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var trait = await s.Traits.CreateAsync(p, Number("Weight", "g", 0, 100));

        var updated = await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest
        {
            Name = "Fruit weight", Unit = "kg", Min = 1, Max = 9, Direction = "lower", DisplayOrder = 7, Archived = true,
        });

        Assert.Equal(("Fruit weight", "number", "kg", 1m, 9m, "lower", 7, true),
            (updated!.Name, updated.Type, updated.Unit, updated.Min, updated.Max, updated.Direction, updated.DisplayOrder, updated.Archived));

        var restored = await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest { Name = "Fruit weight", Archived = false });
        Assert.False(restored!.Archived);
        Assert.Null(restored.Unit);
        Assert.Equal(7, restored.DisplayOrder);
    }

    [Fact]
    public async Task Update_unknown_trait_is_null_and_bad_input_is_400()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var text = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Remarks", Type = "text" });

        Assert.Null(await s.Traits.UpdateAsync(p, 12345, new UpdateTraitRequest { Name = "x" }));
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, text.Id, new UpdateTraitRequest { Name = "" }), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, text.Id, new UpdateTraitRequest { Name = "Remarks", Unit = "g" }), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, text.Id, new UpdateTraitRequest { Name = "Remarks", Options = new() { new() { Label = "a" } } }), PedigreeCodes.InvalidInput, 400);
    }

    [Fact]
    public async Task Update_rename_to_another_traits_name_is_409_but_a_case_change_of_its_own_is_fine()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        await s.Traits.CreateAsync(p, Number("A"));
        var b = await s.Traits.CreateAsync(p, Number("B"));

        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, b.Id, new UpdateTraitRequest { Name = "a" }), PedigreeCodes.NameTaken, 409);
        var renamed = await s.Traits.UpdateAsync(p, b.Id, new UpdateTraitRequest { Name = "b" });

        Assert.Equal("b", renamed!.Name);
    }

    [Fact]
    public async Task Update_options_relabel_reorder_and_add_keep_ids()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var trait = await s.Traits.CreateAsync(p, Scale("Vigour", "Low", "Medium", "High"));
        var (low, medium, high) = (trait.Options[0].Id, trait.Options[1].Id, trait.Options[2].Id);

        var updated = await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest
        {
            Name = "Vigour",
            Options = new() { new() { Id = high, Label = "Strong" }, new() { Id = low, Label = "Low" }, new() { Label = "Weak" }, new() { Id = medium, Label = "Medium" } },
        });

        Assert.Equal(new[] { "Strong", "Low", "Weak", "Medium" }, updated!.Options.Select(o => o.Label));
        Assert.Equal(new[] { 1, 2, 3, 4 }, updated.Options.Select(o => o.Position));
        Assert.Equal(high, updated.Options[0].Id);
        Assert.Equal(medium, updated.Options[3].Id);
    }

    [Fact]
    public async Task Update_options_swapping_two_labels_works()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var trait = await s.Traits.CreateAsync(p, Category("Colour", "Red", "Green", "Blue"));

        var updated = await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest
        {
            Name = "Colour",
            Options = new()
            {
                new() { Id = trait.Options[0].Id, Label = "Green" },
                new() { Id = trait.Options[1].Id, Label = "Red" },
                new() { Id = trait.Options[2].Id, Label = "Blue" },
            },
        });

        Assert.Equal(new[] { "Green", "Red", "Blue" }, updated!.Options.Select(o => o.Label));
        Assert.Equal(new[] { trait.Options[0].Id, trait.Options[1].Id, trait.Options[2].Id }, updated.Options.Select(o => o.Id));
    }

    [Fact]
    public async Task Update_with_a_null_option_element_is_a_400_not_a_crash()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var trait = await s.Traits.CreateAsync(p, Category("Colour", "Red", "Green"));

        var ex = await TestServices.Rejects(() => s.Traits.UpdateAsync(p, trait.Id,
            new UpdateTraitRequest { Name = "Colour", Options = new() { new() { Id = trait.Options[0].Id, Label = "Red" }, null! } }), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("options", ex.Field);
        Assert.Equal(new[] { "Red", "Green" }, (await s.Traits.GetTraitAsync(p, trait.Id))!.Options.Select(o => o.Label));
    }

    [Fact]
    public async Task Create_with_a_null_option_element_is_a_400()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();

        await TestServices.Rejects(() => s.Traits.CreateAsync(p,
            new CreateTraitRequest { Name = "C", Type = "category", Options = new() { "a", null! } }), PedigreeCodes.InvalidInput, 400);
    }

    [Fact]
    public async Task Update_options_null_leaves_them_and_a_removed_unused_option_goes()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var trait = await s.Traits.CreateAsync(p, Category("Colour", "Red", "Green", "Blue"));

        var same = await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest { Name = "Colour" });
        Assert.Equal(3, same!.Options.Count);

        var fewer = await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = trait.Options[0].Id, Label = "Red" }, new() { Id = trait.Options[2].Id, Label = "Blue" } },
        });
        Assert.Equal(new[] { "Red", "Blue" }, fewer!.Options.Select(o => o.Label));
        Assert.Equal(2, await s.Db.TraitOptions.CountAsync());
    }

    [Fact]
    public async Task Update_cannot_remove_an_option_an_observation_uses()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var plant = await s.FounderAsync(p);
        var trait = await s.Traits.CreateAsync(p, Category("Colour", "Red", "Green"));
        await s.Observations.CreateAsync(p, plant.PlantId, new CreateObservationsRequest { Items = new() { Obs.Option(trait.Id, trait.Options[1].Id) } });

        var ex = await TestServices.Rejects(() => s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = trait.Options[0].Id, Label = "Red" }, new() { Label = "Blue" } },
        }), PedigreeCodes.OptionInUse, 409);

        Assert.Equal("options", ex.Field);
        Assert.Equal(new[] { "Red", "Green" }, (await s.Traits.GetTraitAsync(p, trait.Id))!.Options.Select(o => o.Label));
    }

    [Fact]
    public async Task Update_options_rejects_foreign_ids_duplicates_and_too_few_levels()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var a = await s.Traits.CreateAsync(p, Scale("A", "x", "y"));
        var b = await s.Traits.CreateAsync(p, Scale("B", "x", "y"));

        // An option id of another trait is the same 400 as an unknown one.
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, a.Id, new UpdateTraitRequest
        {
            Name = "A", Options = new() { new() { Id = b.Options[0].Id, Label = "x" }, new() { Label = "y" } },
        }), PedigreeCodes.InvalidOption, 400);
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, a.Id, new UpdateTraitRequest
        {
            Name = "A", Options = new() { new() { Id = 99999, Label = "x" }, new() { Label = "y" } },
        }), PedigreeCodes.InvalidOption, 400);
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, a.Id, new UpdateTraitRequest
        {
            Name = "A", Options = new() { new() { Id = a.Options[0].Id, Label = "x" }, new() { Id = a.Options[0].Id, Label = "z" } },
        }), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, a.Id, new UpdateTraitRequest
        {
            Name = "A", Options = new() { new() { Id = a.Options[0].Id, Label = "x" } },
        }), PedigreeCodes.InvalidInput, 400);
        Assert.Equal(new[] { "x", "y" }, (await s.Traits.GetTraitAsync(p, a.Id))!.Options.Select(o => o.Label));
    }

    [Fact]
    public async Task Update_min_max_change_does_not_touch_existing_observations()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var plant = await s.FounderAsync(p);
        var trait = await s.Traits.CreateAsync(p, Number("W", "g", 0, 100));
        await s.Observations.CreateAsync(p, plant.PlantId, new CreateObservationsRequest { Items = new() { Obs.Number(trait.Id, 90) } });

        await s.Traits.UpdateAsync(p, trait.Id, new UpdateTraitRequest { Name = "W", Unit = "g", Min = 0, Max = 10 });

        Assert.Equal(90m, (await s.Db.PlantObservations.SingleAsync()).NumericValue);
    }

    // ---- delete ----

    [Fact]
    public async Task Delete_without_observations_removes_the_trait_and_its_options()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var trait = await s.Traits.CreateAsync(p, Category());

        var result = await s.Traits.DeleteAsync(p, trait.Id, confirm: false);

        Assert.Equal(DeleteTraitStatus.Deleted, result.Status);
        Assert.Equal(0, result.ObservationCount);
        Assert.Empty(await s.Db.TraitDefinitions.ToListAsync());
        Assert.Empty(await s.Db.TraitOptions.ToListAsync());
    }

    [Fact]
    public async Task Delete_with_observations_needs_confirm_and_reports_the_count()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var plant = await s.FounderAsync(p);
        var trait = await s.Traits.CreateAsync(p, Number());
        var keep = await s.Traits.CreateAsync(p, Number("Keep", null));
        await s.Observations.CreateAsync(p, plant.PlantId, new CreateObservationsRequest
        {
            Items = new() { Obs.Number(trait.Id, 1), Obs.Number(trait.Id, 2), Obs.Number(keep.Id, 3) },
        });

        var refused = await s.Traits.DeleteAsync(p, trait.Id, confirm: false);
        Assert.Equal((DeleteTraitStatus.HasObservations, 2), (refused.Status, refused.ObservationCount));
        Assert.Equal(3, await s.Db.PlantObservations.CountAsync());

        var done = await s.Traits.DeleteAsync(p, trait.Id, confirm: true);
        Assert.Equal((DeleteTraitStatus.Deleted, 2), (done.Status, done.ObservationCount));
        Assert.Equal(new[] { keep.Id }, await s.Db.PlantObservations.Select(o => o.TraitId).ToListAsync());
    }

    [Fact]
    public async Task Delete_unknown_or_other_projects_trait_is_not_found_and_changes_nothing()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        await s.ProjectAsync("u2", "p2");
        var theirs = await s.Traits.CreateAsync("p2", Number());

        Assert.Equal(DeleteTraitStatus.NotFound, (await s.Traits.DeleteAsync(p, theirs.Id, confirm: true)).Status);
        Assert.Equal(DeleteTraitStatus.NotFound, (await s.Traits.DeleteAsync(p, 424242, confirm: true)).Status);
        Assert.Equal(1, await s.Db.TraitDefinitions.CountAsync());
    }
}

// Request-building helpers shared by the trait and observation tests.
internal static class Obs
{
    public static System.Text.Json.JsonElement J(string json) => System.Text.Json.JsonDocument.Parse(json).RootElement.Clone();

    public static ObservationInput Number(int traitId, decimal value, string? on = null) =>
        new() { TraitId = traitId, Value = J(value.ToString(System.Globalization.CultureInfo.InvariantCulture)), ObservedOn = on is null ? null : DateOnly.Parse(on) };

    public static ObservationInput Text(int traitId, string value, string? on = null) =>
        new() { TraitId = traitId, Value = J(System.Text.Json.JsonSerializer.Serialize(value)), ObservedOn = on is null ? null : DateOnly.Parse(on) };

    public static ObservationInput Bool(int traitId, bool value) => new() { TraitId = traitId, Value = J(value ? "true" : "false") };

    public static ObservationInput Option(int traitId, int optionId, string? on = null) =>
        new() { TraitId = traitId, OptionId = optionId, ObservedOn = on is null ? null : DateOnly.Parse(on) };
}
