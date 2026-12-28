using System.ComponentModel.DataAnnotations;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

// Step 9, S2: the AI fields of a trait (aiSuggest, aiHowToJudge, option aiNote) and what keeps them off the offline bundle.
public class TraitAiFieldsTests
{
    private static async Task<(TestServices S, string P)> NewAsync()
    {
        var s = TestServices.Create();
        return (s, await s.ProjectAsync());
    }

    private static CreateTraitRequest Colour(Action<CreateTraitRequest>? edit = null)
    {
        var r = new CreateTraitRequest { Name = "Fruit colour", Type = "category", Options = new() { "Purple", "Red" } };
        edit?.Invoke(r);
        return r;
    }

    // ---- create ----

    [Fact]
    public async Task Create_stores_the_ai_flag_the_how_to_judge_text_and_the_option_notes()
    {
        var (s, p) = await NewAsync();

        var trait = await s.Traits.CreateAsync(p, Colour(r =>
        {
            r.AiSuggest = true;
            r.AiHowToJudge = "  Look at the ripe fruit.  ";
            r.AiOptionNotes = new() { "dusky red-brown, often green shoulders", null };
        }));

        Assert.True(trait.AiSuggest);
        Assert.False(trait.AiLessReliable);
        Assert.Equal("Look at the ripe fruit.", trait.AiHowToJudge);
        Assert.Equal(new string?[] { "dusky red-brown, often green shoulders", null }, trait.Options.Select(o => o.AiNote));
        var stored = await s.Db.TraitDefinitions.AsNoTracking().Include(t => t.Options).SingleAsync();
        Assert.True(stored.AiSuggest);
        Assert.False(stored.AiLessReliable);
    }

    [Fact]
    public async Task A_trait_made_without_the_ai_fields_has_them_off_and_empty()
    {
        var (s, p) = await NewAsync();

        var trait = await s.Traits.CreateAsync(p, Colour());

        Assert.False(trait.AiSuggest);
        Assert.False(trait.AiLessReliable);
        Assert.Null(trait.AiHowToJudge);
        Assert.All(trait.Options, o => Assert.Null(o.AiNote));
    }

    [Theory]
    [InlineData("number", false)]
    [InlineData("text", false)]
    [InlineData("scale", true)]
    [InlineData("category", true)]
    [InlineData("boolean", true)]
    public async Task Only_scale_category_and_boolean_traits_can_be_ai_suggested(string type, bool allowed)
    {
        var (s, p) = await NewAsync();
        var request = new CreateTraitRequest
        {
            Name = "T", Type = type, AiSuggest = true,
            Options = type is "scale" ? new() { "Low", "High" } : type is "category" ? new() { "A" } : null,
        };

        if (allowed)
        {
            Assert.True((await s.Traits.CreateAsync(p, request)).AiSuggest);
        }
        else
        {
            var ex = await TestServices.Rejects(() => s.Traits.CreateAsync(p, request), PedigreeCodes.AiTraitType, 400);
            Assert.Equal("aiSuggest", ex.Field);
            Assert.Empty(await s.Db.TraitDefinitions.ToListAsync());
        }
    }

    [Fact]
    public async Task Create_refuses_a_how_to_judge_text_that_is_too_long_or_not_plain()
    {
        var (s, p) = await NewAsync();

        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Colour(r => r.AiHowToJudge = new string('a', 301))), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Colour(r => r.AiHowToJudge = "line\u0007bell")), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Colour(r => r.AiHowToJudge = "zero\u200bwidth")), PedigreeCodes.InvalidInput, 400);
        Assert.Equal(new string('a', 300), (await s.Traits.CreateAsync(p, Colour(r => r.AiHowToJudge = new string('a', 300)))).AiHowToJudge);
        Assert.Empty(await s.Db.TraitDefinitions.Where(t => t.Name == "x").ToListAsync());
    }

    [Fact]
    public async Task Create_refuses_option_notes_that_are_too_long_not_plain_or_not_one_per_option()
    {
        var (s, p) = await NewAsync();

        var tooLong = await TestServices.Rejects(() => s.Traits.CreateAsync(p, Colour(r => r.AiOptionNotes = new() { new string('n', 301), null })), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Colour(r => r.AiOptionNotes = new() { null, "a\nb\u0000" })), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => s.Traits.CreateAsync(p, Colour(r => r.AiOptionNotes = new() { "only one" })), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("aiOptionNotes[0]", tooLong.Field);
        Assert.Empty(await s.Db.TraitDefinitions.ToListAsync());
    }

    // ---- update ----

    private static UpdateTraitRequest Same(TraitDto t, Action<UpdateTraitRequest>? edit = null)
    {
        var r = new UpdateTraitRequest
        {
            Name = t.Name, Unit = t.Unit, Min = t.Min, Max = t.Max, Direction = t.Direction,
            Options = t.Options.Select(o => new TraitOptionRequest { Id = o.Id, Label = o.Label }).ToList(),
        };
        edit?.Invoke(r);
        return r;
    }

    [Fact]
    public async Task An_update_that_leaves_the_ai_fields_out_keeps_them()
    {
        var (s, p) = await NewAsync();
        var trait = await s.Traits.CreateAsync(p, Colour(r =>
        {
            r.AiSuggest = true;
            r.AiHowToJudge = "ripe fruit";
            r.AiOptionNotes = new() { "dark", "bright" };
        }));

        var updated = (await s.Traits.UpdateAsync(p, trait.Id, Same(trait, r => r.Name = "Colour of fruit")))!;

        Assert.True(updated.AiSuggest);
        Assert.Equal("ripe fruit", updated.AiHowToJudge);
        Assert.Equal(new string?[] { "dark", "bright" }, updated.Options.Select(o => o.AiNote));
    }

    [Fact]
    public async Task An_update_sets_changes_and_clears_the_ai_fields()
    {
        var (s, p) = await NewAsync();
        var trait = await s.Traits.CreateAsync(p, Colour());

        var on = (await s.Traits.UpdateAsync(p, trait.Id, Same(trait, r =>
        {
            r.AiSuggest = true;
            r.AiHowToJudge = "ripe fruit";
            r.Options![0].AiNote = "dark";
            r.Options.Add(new TraitOptionRequest { Label = "Yellow", AiNote = " pale " });
        })))!;
        Assert.True(on.AiSuggest);
        Assert.Equal("ripe fruit", on.AiHowToJudge);
        Assert.Equal(new string?[] { "dark", null, "pale" }, on.Options.Select(o => o.AiNote));

        var cleared = (await s.Traits.UpdateAsync(p, trait.Id, Same(on, r =>
        {
            r.AiSuggest = false;
            r.AiHowToJudge = "";
            r.Options![0].AiNote = "";
            r.Options[2].AiNote = "bright pale";
        })))!;
        Assert.False(cleared.AiSuggest);
        Assert.Null(cleared.AiHowToJudge);
        Assert.Equal(new string?[] { null, null, "bright pale" }, cleared.Options.Select(o => o.AiNote));
    }

    [Fact]
    public async Task Turning_ai_off_keeps_the_ai_values_already_stored()
    {
        var (s, p) = await NewAsync();
        var plant = await s.FounderAsync(p);
        var trait = await s.Traits.CreateAsync(p, Colour(r => r.AiSuggest = true));
        s.Db.PlantObservations.Add(new PlantObservation
        {
            ProjectId = p, PlantId = plant.PlantId, TraitId = trait.Id, OptionId = trait.Options[0].Id, ObservedOn = new DateOnly(2026, 6, 1),
            Source = ObservationSources.AiSuggested, Confirmed = false, CreatedAt = DateTime.UtcNow,
        });
        await s.Db.SaveChangesAsync();

        await s.Traits.UpdateAsync(p, trait.Id, Same(trait, r => r.AiSuggest = false));

        Assert.Equal(1, await s.Db.PlantObservations.CountAsync());
    }

    [Fact]
    public async Task Update_refuses_ai_on_a_number_trait_and_bad_notes_and_changes_nothing()
    {
        var (s, p) = await NewAsync();
        var number = await s.Traits.CreateAsync(p, new CreateTraitRequest { Name = "Weight", Type = "number" });
        var colour = await s.Traits.CreateAsync(p, Colour());

        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, number.Id, Same(number, r => r.AiSuggest = true)), PedigreeCodes.AiTraitType, 400);
        await TestServices.Rejects(() => s.Traits.UpdateAsync(p, colour.Id, Same(colour, r => r.AiHowToJudge = new string('x', 301))), PedigreeCodes.InvalidInput, 400);
        var bad = await TestServices.Rejects(() => s.Traits.UpdateAsync(p, colour.Id, Same(colour, r => r.Options![1].AiNote = "bell\u0007")), PedigreeCodes.InvalidInput, 400);

        Assert.Equal("options[1].aiNote", bad.Field);
        Assert.False((await s.Traits.GetTraitAsync(p, number.Id))!.AiSuggest);
        Assert.All((await s.Traits.GetTraitAsync(p, colour.Id))!.Options, o => Assert.Null(o.AiNote));
    }

    // ---- who may set what ----

    [Fact]
    public void Requests_carry_no_ids_and_the_length_caps_are_validated_by_annotations()
    {
        foreach (var type in new[] { typeof(CreateTraitRequest), typeof(UpdateTraitRequest), typeof(TraitOptionRequest) })
        {
            Assert.DoesNotContain(type.GetProperties(), p => p.Name is "ProjectId" or "UserId" or "Id" && type != typeof(TraitOptionRequest));
        }

        bool Valid(object o) => Validator.TryValidateObject(o, new ValidationContext(o), new List<ValidationResult>(), validateAllProperties: true);
        Assert.False(Valid(new CreateTraitRequest { Name = "T", Type = "number", AiHowToJudge = new string('a', 301) }));
        Assert.False(Valid(new UpdateTraitRequest { Name = "T", AiHowToJudge = new string('a', 301) }));
        Assert.False(Valid(new TraitOptionRequest { Label = "A", AiNote = new string('a', 301) }));
        Assert.True(Valid(new TraitOptionRequest { Label = "A", AiNote = new string('a', 300) }));
    }

    [Fact]
    public async Task The_owner_can_set_the_less_reliable_flag_on_create_independent_of_ai_suggest()
    {
        var (s, p) = await NewAsync();
        var json = """{"name":"Leaf damage","type":"scale","options":["1","2"],"aiSuggest":false,"aiLessReliable":true}""";
        var request = JsonSerializer.Deserialize<CreateTraitRequest>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

        var trait = await s.Traits.CreateAsync(p, request);

        Assert.False(trait.AiSuggest);
        Assert.True(trait.AiLessReliable);
        Assert.True((await s.Db.TraitDefinitions.AsNoTracking().SingleAsync()).AiLessReliable);
    }

    [Fact]
    public async Task Update_sets_clears_and_keeps_the_less_reliable_flag()
    {
        var (s, p) = await NewAsync();
        var trait = await s.Traits.CreateAsync(p, Colour(r => r.AiLessReliable = true));
        Assert.True(trait.AiLessReliable);

        var kept = (await s.Traits.UpdateAsync(p, trait.Id, Same(trait, r => r.Name = "Renamed")))!;
        Assert.True(kept.AiLessReliable);

        var cleared = (await s.Traits.UpdateAsync(p, trait.Id, Same(kept, r => r.AiLessReliable = false)))!;
        Assert.False(cleared.AiLessReliable);

        var set = (await s.Traits.UpdateAsync(p, trait.Id, Same(cleared, r => r.AiLessReliable = true)))!;
        Assert.True(set.AiLessReliable);
        Assert.False(set.AiSuggest);
    }

    // ---- the offline bundle (AC-23) ----

    [Fact]
    public async Task The_offline_bundle_json_has_no_ai_property_even_when_a_trait_has_every_ai_field()
    {
        var (s, p) = await NewAsync();
        var plant = await s.FounderAsync(p);
        var trait = await s.Traits.CreateAsync(p, Colour(r =>
        {
            r.AiSuggest = true;
            r.AiHowToJudge = "ripe fruit";
            r.AiOptionNotes = new() { "dark", "bright" };
        }));
        var stored = await s.Db.TraitDefinitions.SingleAsync();
        stored.AiLessReliable = true;
        s.Db.PlantObservations.Add(new PlantObservation
        {
            ProjectId = p, PlantId = plant.PlantId, TraitId = trait.Id, OptionId = trait.Options[0].Id, ObservedOn = new DateOnly(2026, 6, 1),
            Source = ObservationSources.AiSuggested, Confirmed = true, CreatedAt = DateTime.UtcNow,
        });
        await s.Db.SaveChangesAsync();

        var bundle = (await s.Bundles.GetBundleAsync(p, plant.PopulationId, 1, 500))!;
        var json = JsonSerializer.Serialize(bundle, new JsonSerializerOptions(JsonSerializerDefaults.Web));

        Assert.Contains("\"Fruit colour\"", json);
        Assert.DoesNotContain("ripe fruit", json);   // the how-to-judge text
        Assert.DoesNotContain("dark", json);         // an option note
        Assert.DoesNotContain("bright", json);
        Assert.DoesNotContain("aiSuggest", json);
        Assert.DoesNotContain("aiNote", json);
        Assert.DoesNotContain("aiLessReliable", json);
        Assert.DoesNotContain("aiHowToJudge", json);
        Assert.Empty(AiPropertyNames(JsonDocument.Parse(json).RootElement));
    }

    // Every JSON property name that starts with "ai" followed by an upper-case letter, anywhere in the document.
    private static List<string> AiPropertyNames(JsonElement e)
    {
        var found = new List<string>();
        void Walk(JsonElement x)
        {
            if (x.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in x.EnumerateObject())
                {
                    if (prop.Name.StartsWith("ai", StringComparison.OrdinalIgnoreCase) && prop.Name.Length > 2 && char.IsUpper(prop.Name[2])) found.Add(prop.Name);
                    Walk(prop.Value);
                }
            }
            else if (x.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in x.EnumerateArray()) Walk(item);
            }
        }
        Walk(e);
        return found;
    }

    [Fact]
    public void The_offline_dtos_declare_no_ai_property()
    {
        foreach (var type in new[] { typeof(OfflineTraitDto), typeof(OfflineTraitOptionDto), typeof(OfflineBundleDto), typeof(OfflinePlantDto), typeof(LatestValueDto) })
        {
            Assert.DoesNotContain(type.GetProperties(), p => p.Name.StartsWith("Ai", StringComparison.Ordinal));
        }
    }
}
