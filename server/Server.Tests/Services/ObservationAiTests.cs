using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

// Step 9, S2: an AI suggestion is confirmed or replaced by the breeder, a typed edit never leaves a human value
// labelled AI, and a client can never claim an AI row through the replay path or set the server-owned fields.
public class ObservationAiTests
{
    private sealed class World
    {
        public TestServices S = null!;
        public string P = null!;
        public PlantDto Plant = null!;
        public PlantDto Other = null!;
        public TraitDto Weight = null!;   // number 0..100
        public TraitDto Colour = null!;   // category Red / Yellow
    }

    private static async Task<World> NewWorldAsync()
    {
        var s = TestServices.Create();
        var w = new World { S = s, P = await s.ProjectAsync() };
        w.Plant = await s.FounderAsync(w.P);
        w.Other = await s.FounderAsync(w.P);
        w.Weight = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Weight", Type = "number", Unit = "g", Min = 0, Max = 100 });
        w.Colour = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "Red", "Yellow" } });
        return w;
    }

    private static async Task<PlantObservation> AiRowAsync(World w, TraitDto trait, PlantDto? plant = null, decimal? number = null, int? optionId = null, Guid? clientId = null)
    {
        var row = new PlantObservation
        {
            ProjectId = w.P, PlantId = (plant ?? w.Plant).PlantId, TraitId = trait.Id, NumericValue = number, OptionId = optionId,
            ObservedOn = new DateOnly(2026, 6, 1), Source = ObservationSources.AiSuggested, Confirmed = false, CreatedAt = DateTime.UtcNow,
            ClientId = clientId,
        };
        w.S.Db.PlantObservations.Add(row);
        await w.S.Db.SaveChangesAsync();
        return row;
    }

    private static JsonElement J(string json) => JsonDocument.Parse(json).RootElement.Clone();

    // ---- R-S2-3: a typed edit of an AI row ----

    [Fact]
    public async Task Editing_an_AI_row_makes_it_a_typed_confirmed_value()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Weight, number: 50);

        var updated = await w.S.Observations.UpdateAsync(w.P, w.Plant.PlantId, ai.Id, new UpdateObservationRequest { Value = J("42") });

        Assert.Equal((ObservationSources.Typed, true, 42m), (updated!.Source, updated.Confirmed, updated.Value));
        var row = await w.S.Db.PlantObservations.AsNoTracking().SingleAsync();
        Assert.Equal((ObservationSources.Typed, true, 42m), (row.Source, row.Confirmed, row.NumericValue));
    }

    [Fact]
    public async Task Editing_an_AI_row_with_the_measured_source_keeps_that_source_and_confirms_it()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Weight, number: 50);

        var updated = await w.S.Observations.UpdateAsync(w.P, w.Plant.PlantId, ai.Id, new UpdateObservationRequest { Value = J("42"), Source = "measured" });

        Assert.Equal((ObservationSources.Measured, true), (updated!.Source, updated.Confirmed));
    }

    [Fact]
    public async Task Editing_a_row_to_the_ai_source_is_still_refused_and_changes_nothing()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Weight, number: 50);

        await TestServices.Rejects(() => w.S.Observations.UpdateAsync(w.P, w.Plant.PlantId, ai.Id,
            new UpdateObservationRequest { Value = J("42"), Source = "ai_suggested" }), PedigreeCodes.InvalidSource, 400);

        var row = await w.S.Db.PlantObservations.AsNoTracking().SingleAsync();
        Assert.Equal((ObservationSources.AiSuggested, false, 50m), (row.Source, row.Confirmed, row.NumericValue));
    }

    [Fact]
    public async Task Creating_a_value_with_the_ai_source_is_refused()
    {
        var w = await NewWorldAsync();
        var input = new ObservationInput { TraitId = w.Weight.Id, Value = J("5"), Source = "ai_suggested" };

        await TestServices.Rejects(() => w.S.Observations.CreateAsync(w.P, w.Plant.PlantId, new CreateObservationsRequest { Items = [input] }),
            PedigreeCodes.InvalidSource, 400);
        Assert.Empty(await w.S.Db.PlantObservations.ToListAsync());
    }

    // ---- confirm ----

    [Fact]
    public async Task Confirm_without_a_value_accepts_the_suggestion_and_keeps_its_value_and_source()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[1].Id);

        var confirmed = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, null);

        Assert.Equal((ObservationSources.AiSuggested, true, "Yellow"), (confirmed!.Source, confirmed.Confirmed, confirmed.OptionLabel));
        Assert.True((await w.S.Db.PlantObservations.AsNoTracking().SingleAsync()).Confirmed);
    }

    [Fact]
    public async Task Confirm_is_idempotent()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Weight, number: 50);

        var first = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, new ConfirmObservationRequest());
        var second = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, null);

        Assert.Equal(JsonSerializer.Serialize(first), JsonSerializer.Serialize(second));
        Assert.Equal(1, await w.S.Db.PlantObservations.CountAsync());
    }

    [Fact]
    public async Task Confirm_with_a_value_turns_the_row_into_the_breeders_typed_confirmed_value()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id);

        var confirmed = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, new ConfirmObservationRequest { OptionId = w.Colour.Options[1].Id });

        Assert.Equal((ObservationSources.Typed, true, "Yellow"), (confirmed!.Source, confirmed.Confirmed, confirmed.OptionLabel));
        var row = await w.S.Db.PlantObservations.AsNoTracking().SingleAsync();
        Assert.Equal((ObservationSources.Typed, true, w.Colour.Options[1].Id), (row.Source, row.Confirmed, row.OptionId));
    }

    [Theory]
    [InlineData("101", "out_of_range")]
    [InlineData("-1", "out_of_range")]
    [InlineData("\"5\"", "invalid_input")]
    [InlineData("true", "invalid_input")]
    public async Task Confirm_with_a_changed_value_checks_the_traits_limits(string json, string code)
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Weight, number: 50);

        await TestServices.Rejects(() => w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, new ConfirmObservationRequest { Value = J(json) }),
            code, 400);

        var row = await w.S.Db.PlantObservations.AsNoTracking().SingleAsync();
        Assert.Equal((ObservationSources.AiSuggested, false, 50m), (row.Source, row.Confirmed, row.NumericValue));
    }

    [Fact]
    public async Task Confirm_with_an_option_of_another_trait_is_refused()
    {
        var w = await NewWorldAsync();
        var vigour = await w.S.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Vigour", Type = "scale", Options = new() { "Low", "High" } });
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id);

        await TestServices.Rejects(() => w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id,
            new ConfirmObservationRequest { OptionId = vigour.Options[0].Id }), PedigreeCodes.InvalidOption, 400);
    }

    [Fact]
    public async Task Confirm_on_a_typed_row_another_plants_row_or_a_missing_id_is_null_and_changes_nothing()
    {
        var w = await NewWorldAsync();
        var typed = (await w.S.Observations.CreateAsync(w.P, w.Plant.PlantId, new CreateObservationsRequest { Items = [new ObservationInput { TraitId = w.Weight.Id, Value = J("5") }] }))![0];
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id);

        Assert.Null(await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, typed.Id, null));
        Assert.Null(await w.S.Observations.ConfirmAsync(w.P, w.Other.PlantId, ai.Id, null));   // another plant of the same project
        Assert.Null(await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, 999_999, null));
        Assert.False((await w.S.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == ai.Id)).Confirmed);
    }

    [Fact]
    public async Task Confirm_on_an_archived_trait_is_a_409()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Weight, number: 50);
        await w.S.Traits.UpdateAsync(w.P, w.Weight.Id, new UpdateTraitRequest { Name = "Weight", Unit = "g", Min = 0, Max = 100, Archived = true });

        await TestServices.Rejects(() => w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, null), PedigreeCodes.TraitArchived, 409);
    }

    [Fact]
    public async Task A_confirmed_suggestion_becomes_a_latest_value_and_a_rejected_one_is_the_existing_delete()
    {
        var w = await NewWorldAsync();
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id);
        Assert.Empty((await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 })).Items.Single(i => i.PlantId == w.Plant.PlantId).Traits);

        await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, null);
        Assert.Single((await w.S.Plants.GetPlantsAsync(w.P, new PlantListQuery { PageSize = 100 })).Items.Single(i => i.PlantId == w.Plant.PlantId).Traits);

        var second = await AiRowAsync(w, w.Weight, number: 5);
        Assert.True(await w.S.Observations.DeleteAsync(w.P, w.Plant.PlantId, second.Id));
        Assert.Equal(1, await w.S.Db.PlantObservations.CountAsync());
    }

    // ---- R-S2-4: the AI client-id namespace ----

    [Fact]
    public void AI_client_ids_are_deterministic_and_all_in_the_reserved_namespace_and_random_ids_are_not()
    {
        var run = Guid.NewGuid();
        var id = AiClientIds.For(run, "plant-1", 7);

        Assert.Equal(id, AiClientIds.For(run, "plant-1", 7));
        Assert.NotEqual(id, AiClientIds.For(run, "plant-1", 8));
        Assert.NotEqual(id, AiClientIds.For(run, "plant-2", 7));
        Assert.NotEqual(id, AiClientIds.For(Guid.NewGuid(), "plant-1", 7));
        Assert.True(AiClientIds.IsReserved(id));
        Assert.Equal('8', id.ToString("D")[14]);   // RFC 9562 version 8
        for (var i = 0; i < 200; i++)
        {
            Assert.True(AiClientIds.IsReserved(AiClientIds.For(Guid.NewGuid(), "p" + i, i)));
            Assert.False(AiClientIds.IsReserved(Guid.NewGuid()));   // browsers make version 4 ids
        }
        Assert.False(AiClientIds.IsReserved(Guid.Parse("018f3b6e-7c4a-7d3e-9a1b-2c3d4e5f6a7b")));   // version 7
    }

    [Fact]
    public async Task The_typed_create_refuses_a_reserved_id_for_the_whole_request_and_never_returns_the_AI_row()
    {
        var w = await NewWorldAsync();
        var id = AiClientIds.For(Guid.NewGuid(), w.Plant.PlantId, w.Colour.Id);
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id, clientId: id);

        var ex = await Assert.ThrowsAsync<PedigreeException>(() => w.S.Observations.CreateBatchAsync(w.P, w.Plant.PlantId,
            new CreateObservationsRequest { Items = [new ObservationInput { TraitId = w.Colour.Id, OptionId = w.Colour.Options[0].Id, ClientId = id }] }));

        Assert.Equal((400, PedigreeCodes.InvalidInput), (ex.StatusCode, ex.Code));
        Assert.Equal(1, await w.S.Db.PlantObservations.CountAsync());
        Assert.False((await w.S.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == ai.Id)).Confirmed);
    }

    [Fact]
    public async Task The_offline_sync_rejects_only_the_item_with_a_reserved_id_and_stores_the_others()
    {
        var w = await NewWorldAsync();
        var reserved = AiClientIds.For(Guid.NewGuid(), w.Plant.PlantId, w.Colour.Id);
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id, clientId: reserved);
        var (good1, good2) = (Guid.NewGuid(), Guid.NewGuid());
        SyncObservationItem Item(Guid id) => new()
        {
            ClientId = id, PlantId = w.Plant.PlantId, TraitId = J(w.Weight.Id.ToString()), Value = J("5"),
        };

        var response = await w.S.Observations.SyncAsync(w.P, new SyncObservationsRequest { Items = [Item(good1), Item(reserved), Item(good2)] });

        Assert.Equal(new[] { "created", "rejected", "created" }, response.Results.Select(r => r.Status));
        Assert.Equal(PedigreeCodes.InvalidInput, response.Results[1].Code);
        Assert.Null(response.Results[1].Observation);
        Assert.Equal(2, await w.S.Db.PlantObservations.CountAsync(o => o.Source == ObservationSources.Typed));
        Assert.Equal(3, await w.S.Db.PlantObservations.CountAsync());
        Assert.False((await w.S.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == ai.Id)).Confirmed);
    }

    // ---- confirm-with-value retry ----

    [Fact]
    public async Task Retrying_a_confirm_with_a_value_that_already_happened_returns_the_current_row()
    {
        var w = await NewWorldAsync();
        var id = AiClientIds.For(Guid.NewGuid(), w.Plant.PlantId, w.Colour.Id);
        var ai = await AiRowAsync(w, w.Colour, optionId: w.Colour.Options[0].Id, clientId: id);
        var request = new ConfirmObservationRequest { OptionId = w.Colour.Options[1].Id };

        var first = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, request);
        var retry = await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, ai.Id, request);

        Assert.Equal(ObservationSources.Typed, first!.Source);
        Assert.Equal(JsonSerializer.Serialize(first), JsonSerializer.Serialize(retry));
        Assert.Equal(1, await w.S.Db.PlantObservations.CountAsync());
    }

    [Fact]
    public async Task A_row_the_breeder_typed_is_still_404_on_confirm_even_with_a_client_id()
    {
        var w = await NewWorldAsync();
        var typed = (await w.S.Observations.CreateAsync(w.P, w.Plant.PlantId,
            new CreateObservationsRequest { Items = [new ObservationInput { TraitId = w.Weight.Id, Value = J("5"), ClientId = Guid.NewGuid() }] }))![0];

        Assert.Null(await w.S.Observations.ConfirmAsync(w.P, w.Plant.PlantId, typed.Id, null));
    }

    // ---- the same-day warning ignores unconfirmed suggestions ----

    [Fact]
    public async Task An_unconfirmed_AI_suggestion_is_not_another_value_for_the_same_day_count()
    {
        var w = await NewWorldAsync();
        var today = new DateOnly(2026, 6, 1);
        await AiRowAsync(w, w.Weight, number: 40);                     // observed 2026-06-01, unconfirmed
        SyncObservationItem Item(Guid id, string value) => new()
        {
            ClientId = id, PlantId = w.Plant.PlantId, TraitId = J(w.Weight.Id.ToString()), Value = J(value), ObservedOn = J($"\"{today:yyyy-MM-dd}\""),
        };

        var one = await w.S.Observations.SyncAsync(w.P, new SyncObservationsRequest { Items = [Item(Guid.NewGuid(), "5")] });
        Assert.Equal(0, one.Results[0].SameDayCount);

        // Confirmed, it does count; and a second typed value counts too.
        var ai = await w.S.Db.PlantObservations.SingleAsync(o => o.Source == ObservationSources.AiSuggested);
        ai.Confirmed = true;
        await w.S.Db.SaveChangesAsync();
        var two = await w.S.Observations.SyncAsync(w.P, new SyncObservationsRequest { Items = [Item(Guid.NewGuid(), "6")] });
        Assert.Equal(2, two.Results[0].SameDayCount);
    }

    [Fact]
    public async Task The_replay_lookup_ignores_an_AI_row_even_if_its_client_id_is_outside_the_reserved_namespace()
    {
        // A plain id on an AI row is only possible by a bug or an old row, so the lookup must not trust the namespace alone.
        var typed = await NewWorldAsync();
        var id = Guid.NewGuid();
        var ai = await AiRowAsync(typed, typed.Colour, optionId: typed.Colour.Options[0].Id, clientId: id);

        var created = await typed.S.Observations.CreateBatchAsync(typed.P, typed.Plant.PlantId,
            new CreateObservationsRequest { Items = [new ObservationInput { TraitId = typed.Colour.Id, OptionId = typed.Colour.Options[0].Id, ClientId = id }] });

        Assert.False(created!.AllReplayed);
        Assert.DoesNotContain(created.Items, o => o.Id == ai.Id || o.Source == ObservationSources.AiSuggested);

        var offline = await NewWorldAsync();
        var ai2 = await AiRowAsync(offline, offline.Colour, optionId: offline.Colour.Options[0].Id, clientId: id);
        var synced = await offline.S.Observations.SyncAsync(offline.P, new SyncObservationsRequest
        {
            Items = [new SyncObservationItem { ClientId = id, PlantId = offline.Plant.PlantId, TraitId = J(offline.Colour.Id.ToString()), OptionId = J(offline.Colour.Options[0].Id.ToString()) }],
        });

        Assert.Equal("created", synced.Results[0].Status);
        Assert.NotEqual(ai2.Id, synced.Results[0].Observation?.Id);
    }

    // ---- R-S2-3: the request DTOs carry no server-owned field ----

    [Fact]
    public void No_request_dto_can_carry_confirmed_ai_fields_or_ids()
    {
        var banned = new[] { "Confirmed", "AiConfidence", "AiReason", "AiRunId", "Id", "ProjectId", "PlantId", "CreatedAt" };
        foreach (var type in new[] { typeof(ObservationInput), typeof(UpdateObservationRequest), typeof(ConfirmObservationRequest), typeof(SyncObservationItem) })
        {
            var names = type.GetProperties().Select(p => p.Name).ToList();
            foreach (var name in banned)
            {
                // PlantId is the offline item's own field (checked against the project's plants); the others never exist.
                if (type == typeof(SyncObservationItem) && name == "PlantId") continue;
                Assert.DoesNotContain(name, names);
            }
        }
    }

    [Fact]
    public async Task Posting_server_owned_json_properties_is_ignored()
    {
        var w = await NewWorldAsync();
        var json = $$"""{"items":[{"traitId":{{w.Weight.Id}},"value":5,"confirmed":false,"aiConfidence":"high","aiReason":"x","aiRunId":"{{Guid.NewGuid()}}"}]}""";
        var request = JsonSerializer.Deserialize<CreateObservationsRequest>(json, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;

        await w.S.Observations.CreateAsync(w.P, w.Plant.PlantId, request);

        var row = await w.S.Db.PlantObservations.AsNoTracking().SingleAsync();
        Assert.Equal((ObservationSources.Typed, true), (row.Source, row.Confirmed));

        var confirm = JsonSerializer.Deserialize<ConfirmObservationRequest>("""{"confirmed":false,"source":"ai_suggested","aiReason":"x"}""", new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        Assert.Null(confirm.OptionId);
        Assert.Null(confirm.Value);
    }
}
