using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

// Selection targets of a trait (weight, wanted value, cuts) and the guard that
// keeps an option that is a target from being removed.
public class TraitTargetTests
{
    private static async Task<(TestServices S, string P, TraitDto Number, TraitDto Scale, TraitDto Colour, TraitDto Flag, TraitDto Note)> NewAsync()
    {
        var s = TestServices.Create();
        var p = await s.ProjectAsync();
        var number = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Weight", Type = "number", Unit = "g" });
        var scale = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Cracking", Type = "scale", Options = new() { "1", "2", "3", "4", "5" } });
        var colour = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "Red", "Green", "Yellow" } });
        var flag = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Resistant", Type = "boolean" });
        var note = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Remarks", Type = "text" });
        return (s, p, number, scale, colour, flag, note);
    }

    // ---- success ----

    [Fact]
    public async Task A_new_trait_has_no_target()
    {
        var (_, _, number, _, _, _, _) = await NewAsync();

        Assert.Equal(0, number.Target.Weight);
        Assert.Null(number.Target.DesiredOptionId);
        Assert.Null(number.Target.CutMin);
        Assert.Null(number.Target.CutMax);
        Assert.Null(number.Target.CutOptionId);
        Assert.Null(number.Target.CutBool);
        Assert.Null(number.Target.UpdatedAt);
    }

    [Fact]
    public async Task Setting_a_number_target_stores_weight_and_cuts_and_stamps_the_time()
    {
        var (s, p, number, _, _, _, _) = await NewAsync();
        var before = DateTime.UtcNow.AddSeconds(-1);

        var dto = await s.Traits.SetTargetAsync(p, number.Id, new TraitTargetRequest { Weight = 3, CutMin = 10.1234567m, CutMax = 500 });

        Assert.NotNull(dto);
        Assert.Equal(3, dto!.Target.Weight);
        Assert.Equal(10.123457m, dto.Target.CutMin);
        Assert.Equal(500m, dto.Target.CutMax);
        Assert.True(dto.Target.UpdatedAt > before);
        // Direction is a separate setting: a weight without one is allowed.
        Assert.Null(dto.Direction);
        // The same answer from a read.
        Assert.Equal(3, (await s.Traits.GetTraitAsync(p, number.Id))!.Target.Weight);
    }

    [Fact]
    public async Task Setting_targets_for_every_type_that_takes_them()
    {
        var (s, p, _, scale, colour, flag, _) = await NewAsync();

        var sc = await s.Traits.SetTargetAsync(p, scale.Id, new TraitTargetRequest { Weight = 2, CutOptionId = scale.Options[3].Id });
        Assert.Equal(scale.Options[3].Id, sc!.Target.CutOptionId);

        var cat = await s.Traits.SetTargetAsync(p, colour.Id, new TraitTargetRequest { Weight = 5, DesiredOptionId = colour.Options[0].Id, CutOptionId = colour.Options[0].Id });
        Assert.Equal(colour.Options[0].Id, cat!.Target.DesiredOptionId);
        Assert.Equal(colour.Options[0].Id, cat.Target.CutOptionId);

        var fl = await s.Traits.SetTargetAsync(p, flag.Id, new TraitTargetRequest { Weight = 1, CutBool = true });
        Assert.True(fl!.Target.CutBool);
    }

    [Fact]
    public async Task A_text_trait_takes_weight_zero_and_nothing_else()
    {
        var (s, p, _, _, _, _, note) = await NewAsync();

        var dto = await s.Traits.SetTargetAsync(p, note.Id, new TraitTargetRequest { Weight = 0 });

        Assert.Equal(0, dto!.Target.Weight);
        Assert.NotNull(dto.Target.UpdatedAt);
    }

    [Fact]
    public async Task A_scale_cut_is_accepted_whatever_the_direction_is()
    {
        var (s, p, _, scale, _, _, _) = await NewAsync();
        var level = scale.Options[3].Id;

        foreach (var direction in new string?[] { null, "none", "higher", "lower" })
        {
            await s.Traits.UpdateAsync(p, scale.Id, new UpdateTraitRequest { Name = "Cracking", Direction = direction });
            var dto = await s.Traits.SetTargetAsync(p, scale.Id, new TraitTargetRequest { Weight = 1, CutOptionId = level });
            Assert.Equal(level, dto!.Target.CutOptionId);
        }
    }

    [Fact]
    public async Task A_second_save_replaces_everything_and_clears_what_is_left_out()
    {
        var (s, p, number, _, _, _, _) = await NewAsync();
        await s.Traits.SetTargetAsync(p, number.Id, new TraitTargetRequest { Weight = 4, CutMin = 1, CutMax = 9 });

        var dto = await s.Traits.SetTargetAsync(p, number.Id, new TraitTargetRequest { Weight = 0, CutMax = 7 });

        Assert.Equal(0, dto!.Target.Weight);
        Assert.Null(dto.Target.CutMin);
        Assert.Equal(7m, dto.Target.CutMax);
    }

    [Fact]
    public async Task An_archived_trait_can_still_be_edited_and_the_project_is_touched()
    {
        var (s, p, number, _, _, _, _) = await NewAsync();
        await s.Traits.UpdateAsync(p, number.Id, new UpdateTraitRequest { Name = "Weight", Unit = "g", Archived = true });
        var project = await s.Db.Projects.SingleAsync(x => x.ProjectId == p);
        project.LastUpdate = new DateTime(2020, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        await s.Db.SaveChangesAsync();

        var dto = await s.Traits.SetTargetAsync(p, number.Id, new TraitTargetRequest { Weight = 2 });

        Assert.True(dto!.Archived);
        Assert.Equal(2, dto.Target.Weight);
        Assert.True((await s.Db.Projects.AsNoTracking().SingleAsync(x => x.ProjectId == p)).LastUpdate > new DateTime(2021, 1, 1));
    }

    [Fact]
    public async Task Editing_the_trait_never_touches_the_targets()
    {
        var (s, p, number, _, _, _, _) = await NewAsync();
        await s.Traits.SetTargetAsync(p, number.Id, new TraitTargetRequest { Weight = 4, CutMin = 1 });

        var dto = await s.Traits.UpdateAsync(p, number.Id, new UpdateTraitRequest { Name = "Fruit weight", Unit = "g", Direction = "higher" });

        Assert.Equal(4, dto!.Target.Weight);
        Assert.Equal(1m, dto.Target.CutMin);
    }

    [Fact]
    public async Task An_unknown_trait_is_null()
    {
        var (s, p, _, _, _, _, _) = await NewAsync();

        Assert.Null(await s.Traits.SetTargetAsync(p, 99999, new TraitTargetRequest { Weight = 1 }));
    }

    // ---- validation ----

    public static IEnumerable<object?[]> Rejected() => new[]
    {
        // trait, request, field, code
        new object?[] { "Remarks", new TraitTargetRequest { Weight = 1 }, "weight", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { Weight = 6 }, "weight", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { Weight = -1 }, "weight", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { DesiredOptionId = 1 }, "desiredOptionId", "invalid_input" },
        new object?[] { "Cracking", new TraitTargetRequest { DesiredOptionId = 1 }, "desiredOptionId", "invalid_input" },
        new object?[] { "Colour", new TraitTargetRequest { CutMin = 1 }, "cutMin", "invalid_input" },
        new object?[] { "Resistant", new TraitTargetRequest { CutMax = 1 }, "cutMax", "invalid_input" },
        new object?[] { "Cracking", new TraitTargetRequest { CutMin = 1 }, "cutMin", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { CutBool = true }, "cutBool", "invalid_input" },
        new object?[] { "Colour", new TraitTargetRequest { CutBool = false }, "cutBool", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { CutOptionId = 1 }, "cutOptionId", "invalid_input" },
        new object?[] { "Resistant", new TraitTargetRequest { CutOptionId = 1 }, "cutOptionId", "invalid_input" },
        new object?[] { "Remarks", new TraitTargetRequest { CutOptionId = 1 }, "cutOptionId", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { CutMin = 5, CutMax = 4 }, "cutMin", "invalid_input" },
        new object?[] { "Weight", new TraitTargetRequest { CutMin = 1_000_000_000_000m }, "cutMin", "out_of_range" },
        new object?[] { "Weight", new TraitTargetRequest { CutMax = -1_000_000_000_000m }, "cutMax", "out_of_range" },
        new object?[] { "Weight", new TraitTargetRequest { CutMax = decimal.MaxValue }, "cutMax", "out_of_range" },
    };

    [Theory]
    [MemberData(nameof(Rejected))]
    public async Task A_target_that_does_not_fit_the_trait_is_refused_and_nothing_is_saved(string traitName, TraitTargetRequest request, string field, string code)
    {
        var (s, p, _, _, _, _, _) = await NewAsync();
        var trait = (await s.Traits.GetTraitsAsync(p, true)).Single(t => t.Name == traitName);

        // Option ids in the table above are placeholders; a real one of the trait keeps the type rule the one that fires.
        var real = trait.Options.FirstOrDefault()?.Id;
        if (request.DesiredOptionId is not null) request.DesiredOptionId = real ?? 1;
        if (request.CutOptionId is not null) request.CutOptionId = real ?? 1;

        var ex = await TestServices.Rejects(() => s.Traits.SetTargetAsync(p, trait.Id, request), code, 400);

        Assert.Equal(field, ex.Field);
        var after = await s.Traits.GetTraitAsync(p, trait.Id);
        Assert.Equal(0, after!.Target.Weight);
        Assert.Null(after.Target.UpdatedAt);
    }

    [Fact]
    public async Task An_option_of_another_trait_or_another_project_is_refused()
    {
        var (s, p, _, scale, colour, _, _) = await NewAsync();
        await s.ProjectAsync("u2", "p2");
        var theirs = await s.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Theirs", Type = "category", Options = new() { "x" } });

        // Another trait of the same project, and a trait of another project.
        await TestServices.Rejects(() => s.Traits.SetTargetAsync(p, colour.Id,
            new TraitTargetRequest { Weight = 1, DesiredOptionId = scale.Options[0].Id }), "invalid_option", 400);
        await TestServices.Rejects(() => s.Traits.SetTargetAsync(p, colour.Id,
            new TraitTargetRequest { Weight = 1, DesiredOptionId = theirs.Options[0].Id }), "invalid_option", 400);
        await TestServices.Rejects(() => s.Traits.SetTargetAsync(p, colour.Id,
            new TraitTargetRequest { Weight = 1, CutOptionId = theirs.Options[0].Id }), "invalid_option", 400);
        await TestServices.Rejects(() => s.Traits.SetTargetAsync(p, scale.Id,
            new TraitTargetRequest { Weight = 1, CutOptionId = colour.Options[0].Id }), "invalid_option", 400);
        await TestServices.Rejects(() => s.Traits.SetTargetAsync(p, colour.Id,
            new TraitTargetRequest { Weight = 1, DesiredOptionId = 999999 }), "invalid_option", 400);

        Assert.Equal(0, (await s.Traits.GetTraitAsync(p, colour.Id))!.Target.Weight);
    }

    // ---- option in use ----

    [Fact]
    public async Task An_option_that_is_the_wanted_value_or_a_limit_cannot_be_removed()
    {
        var (s, p, _, scale, colour, _, _) = await NewAsync();
        await s.Traits.SetTargetAsync(p, colour.Id, new TraitTargetRequest { Weight = 1, DesiredOptionId = colour.Options[1].Id });
        await s.Traits.SetTargetAsync(p, scale.Id, new TraitTargetRequest { Weight = 1, CutOptionId = scale.Options[3].Id });

        // The wanted value ("Green") left out of the new list.
        var ex = await TestServices.Rejects(() => s.Traits.UpdateAsync(p, colour.Id, new UpdateTraitRequest
        {
            Name = "Colour",
            Options = new() { new() { Id = colour.Options[0].Id, Label = "Red" }, new() { Id = colour.Options[2].Id, Label = "Yellow" } },
        }), "option_in_use", 409);
        Assert.Equal("That option is a target or limit. Change the target first.", ex.Message);
        Assert.Equal(3, (await s.Traits.GetTraitAsync(p, colour.Id))!.Options.Count);

        // The scale level that is a limit.
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, scale.Id, new UpdateTraitRequest
        {
            Name = "Cracking",
            Options = scale.Options.Where(o => o.Id != scale.Options[3].Id).Select(o => new TraitOptionRequest { Id = o.Id, Label = o.Label }).ToList(),
        }), "option_in_use", 409);
        Assert.Equal(5, (await s.Traits.GetTraitAsync(p, scale.Id))!.Options.Count);
        Assert.Equal(scale.Options[3].Id, (await s.Traits.GetTraitAsync(p, scale.Id))!.Target.CutOptionId);
    }

    [Fact]
    public async Task Other_options_can_go_and_a_target_option_can_be_relabelled_or_removed_after_the_target_changes()
    {
        var (s, p, _, _, colour, _, _) = await NewAsync();
        await s.Traits.SetTargetAsync(p, colour.Id, new TraitTargetRequest { Weight = 1, DesiredOptionId = colour.Options[1].Id });

        // Removing a different option and relabelling the wanted one is fine.
        var dto = await s.Traits.UpdateAsync(p, colour.Id, new UpdateTraitRequest
        {
            Name = "Colour",
            Options = new() { new() { Id = colour.Options[0].Id, Label = "Red" }, new() { Id = colour.Options[1].Id, Label = "Dark green" } },
        });
        Assert.Equal(new[] { "Red", "Dark green" }, dto!.Options.Select(o => o.Label));
        Assert.Equal(colour.Options[1].Id, dto.Target.DesiredOptionId);

        // Change the target first, then the option can go.
        await s.Traits.SetTargetAsync(p, colour.Id, new TraitTargetRequest { Weight = 1, DesiredOptionId = colour.Options[0].Id });
        dto = await s.Traits.UpdateAsync(p, colour.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = colour.Options[0].Id, Label = "Red" } },
        });
        Assert.Single(dto!.Options);
    }
}
