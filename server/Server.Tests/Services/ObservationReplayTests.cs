using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Services;

// Replay-safe observations: a client id on the typed create, and the offline sync with per-item answers.
public class ObservationReplayTests
{
    private sealed class FixedTime(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    private static readonly DateTimeOffset Now = new(2026, 12, 14, 12, 0, 0, TimeSpan.Zero);

    private sealed class World
    {
        public TestServices S = null!;
        public string P = null!;
        public PlantDto Plant = null!;
        public PlantDto Other = null!;
        public TraitDto Weight = null!;   // number 0..100
        public TraitDto Vigour = null!;   // scale
        public TraitDto Remarks = null!;  // text
        public ObservationService Obs = null!;
    }

    private static async Task<World> NewWorldAsync(DateTimeOffset? now = null)
    {
        var s = TestServices.Create();
        var w = new World { S = s, P = await s.ProjectAsync() };
        w.Plant = await s.FounderAsync(w.P);
        w.Other = await s.FounderAsync(w.P);
        w.Weight = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Weight", Type = "number", Unit = "g", Min = 0, Max = 100 });
        w.Vigour = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Vigour", Type = "scale", Options = new() { "Low", "Medium", "High" } });
        w.Remarks = await s.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Remarks", Type = "text" });
        w.Obs = new ObservationService(s.Db, new FixedTime(now ?? Now));
        return w;
    }

    private static CreateObservationsRequest Req(params ObservationInput[] items) => new() { Items = items.ToList() };

    private static ObservationInput WithId(ObservationInput input, Guid id)
    {
        input.ClientId = id;
        return input;
    }

    private static System.Text.Json.JsonElement? Js(object? value) =>
        value is null ? null : Obs.J(System.Text.Json.JsonSerializer.Serialize(value));

    private static SyncObservationItem Item(Guid id, string plantId, int traitId, string? valueJson = null, int? optionId = null,
        string? on = null, DateTimeOffset? recordedAt = null, string? source = null) => new()
    {
        ClientId = id,
        PlantId = plantId,
        TraitId = Js(traitId),
        Value = valueJson is null ? null : Obs.J(valueJson),
        OptionId = Js(optionId),
        ObservedOn = Js(on),
        RecordedAt = recordedAt is null ? null : Js(recordedAt.Value.ToString("O")),
        Source = Js(source),
    };

    private static SyncObservationsRequest Sync(params SyncObservationItem[] items) => new() { Items = items.ToList() };

    private static Task SetArchivedAsync(World w, TraitDto t, bool archived) =>
        w.S.Traits.UpdateAsync(w.P, t.Id, new UpdateTraitRequest { Name = t.Name, Unit = t.Unit, Min = t.Min, Max = t.Max, Archived = archived });

    private static async Task<int> CountAsync(World w) => await w.S.Db.PlantObservations.CountAsync(o => o.ProjectId == w.P);

    // ---- typed create with a client id ----

    [Fact]
    public async Task Create_with_a_client_id_stores_it_and_returns_it()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();

        var result = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));

        Assert.False(result!.AllReplayed);
        Assert.Equal(id, Assert.Single(result.Items).ClientId);
        Assert.Equal(id, (await w.S.Db.PlantObservations.SingleAsync()).ClientId);
    }

    [Fact]
    public async Task Create_without_a_client_id_still_works_and_twice_gives_two_rows()
    {
        var w = await NewWorldAsync();

        var a = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5)));
        var b = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5)));

        Assert.False(a!.AllReplayed);
        Assert.False(b!.AllReplayed);
        Assert.Null(a.Items[0].ClientId);
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Create_replay_returns_the_stored_row_adds_nothing_and_says_all_replayed()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        var first = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));

        var again = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));

        Assert.True(again!.AllReplayed);
        Assert.Equal(first!.Items[0].Id, again.Items[0].Id);
        Assert.Equal(1, await CountAsync(w));
    }

    [Fact]
    public async Task Create_replay_on_another_day_with_no_date_is_still_a_replay_and_keeps_the_original_row()
    {
        var w = await NewWorldAsync(Now);
        var id = Guid.NewGuid();
        var first = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));
        var later = new ObservationService(w.S.Db, new FixedTime(Now.AddDays(3)));

        var again = await later.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));

        Assert.True(again!.AllReplayed);
        Assert.Equal(first!.Items[0].ObservedOn, again.Items[0].ObservedOn);
        Assert.Equal(first.Items[0].CreatedAt, again.Items[0].CreatedAt);
    }

    [Fact]
    public async Task Create_mixed_batch_adds_only_the_new_items_and_is_not_all_replayed()
    {
        var w = await NewWorldAsync();
        var old = Guid.NewGuid();
        await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), old)));

        var result = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(
            WithId(Obs.Number(w.Weight.Id, 5), old), WithId(Obs.Number(w.Weight.Id, 6), Guid.NewGuid())));

        Assert.False(result!.AllReplayed);
        Assert.Equal(2, result.Items.Count);
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Create_same_id_with_another_value_trait_or_plant_is_409_client_id_conflict_and_changes_nothing()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));

        var otherValue = await Assert.ThrowsAsync<PedigreeException>(() =>
            w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 6), id))));
        var otherTrait = await Assert.ThrowsAsync<PedigreeException>(() =>
            w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Text(w.Remarks.Id, "x"), id))));
        var otherPlant = await Assert.ThrowsAsync<PedigreeException>(() =>
            w.Obs.CreateBatchAsync(w.P, w.Other.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id))));

        foreach (var ex in new[] { otherValue, otherTrait, otherPlant })
        {
            Assert.Equal((409, PedigreeCodes.ClientIdConflict), (ex.StatusCode, ex.Code));
        }
        Assert.Equal(1, await CountAsync(w));
        Assert.Equal(5m, (await w.S.Db.PlantObservations.SingleAsync()).NumericValue);
    }

    [Fact]
    public async Task Create_a_conflict_in_one_item_saves_none_of_the_batch()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));

        await Assert.ThrowsAsync<PedigreeException>(() => w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(
            WithId(Obs.Number(w.Weight.Id, 7), Guid.NewGuid()), WithId(Obs.Number(w.Weight.Id, 6), id))));

        Assert.Equal(1, await CountAsync(w));
    }

    [Fact]
    public async Task Create_same_client_id_twice_in_one_request_is_400_invalid_input()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();

        var ex = await Assert.ThrowsAsync<PedigreeException>(() => w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(
            WithId(Obs.Number(w.Weight.Id, 5), id), WithId(Obs.Number(w.Weight.Id, 6), id))));

        Assert.Equal((400, PedigreeCodes.InvalidInput, "items[1].clientId"), (ex.StatusCode, ex.Code, ex.Field));
        Assert.Equal(0, await CountAsync(w));
    }

    [Fact]
    public async Task Create_an_empty_client_id_is_400()
    {
        var w = await NewWorldAsync();

        var ex = await Assert.ThrowsAsync<PedigreeException>(() =>
            w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), Guid.Empty))));

        Assert.Equal(PedigreeCodes.InvalidInput, ex.Code);
    }

    [Fact]
    public async Task Create_replay_of_a_saved_value_still_answers_when_its_trait_was_archived_or_its_range_tightened_since()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        var first = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 50), id)));
        await w.S.Traits.UpdateAsync(w.P, w.Weight.Id, new UpdateTraitRequest { Name = "Weight", Unit = "g", Min = 0, Max = 10 });
        var tightened = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 50), id)));
        await SetArchivedAsync(w, w.Weight, true);

        var archived = await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 50), id)));

        Assert.True(tightened!.AllReplayed);
        Assert.True(archived!.AllReplayed);
        Assert.Equal(first!.Items[0].Id, archived.Items[0].Id);
        Assert.Equal(1, await CountAsync(w));
        // A different value under that id is still a conflict, and a NEW item is still checked in full.
        var ex = await Assert.ThrowsAsync<PedigreeException>(() => w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 51), id))));
        Assert.Equal(PedigreeCodes.ClientIdConflict, ex.Code);
        var fresh = await Assert.ThrowsAsync<PedigreeException>(() => w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), Guid.NewGuid()))));
        Assert.Equal(PedigreeCodes.TraitArchived, fresh.Code);
    }

    [Fact]
    public async Task Create_a_lone_surrogate_in_the_text_value_or_the_note_is_400_invalid_input()
    {
        var w = await NewWorldAsync();
        var text = Obs.Text(w.Remarks.Id, "x");
        text.Value = Obs.J("\"x\\ud800y\"");
        var note = Obs.Number(w.Weight.Id, 5);
        note.Note = "x\ud800y";

        foreach (var bad in new[] { text, note })
        {
            var ex = await Assert.ThrowsAsync<PedigreeException>(() => w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(bad)));
            Assert.Equal((400, PedigreeCodes.InvalidInput), (ex.StatusCode, ex.Code));
        }
        Assert.Equal(0, await CountAsync(w));
    }

    [Fact]
    public async Task Create_replay_after_the_plant_was_deleted_is_404_and_does_not_resurrect_anything()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));
        await w.S.Plants.DeleteAsync(w.P, w.Plant.PlantId, true);

        Assert.Null(await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id))));
        Assert.Equal(0, await CountAsync(w));
    }

    [Fact]
    public async Task Create_a_client_id_of_another_project_is_not_a_replay_here()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        await w.Obs.CreateBatchAsync(w.P, w.Plant.PlantId, Req(WithId(Obs.Number(w.Weight.Id, 5), id)));
        var p2 = await w.S.ProjectAsync("u2", "p2");
        var plant2 = await w.S.FounderAsync(p2);
        var weight2 = await w.S.Traits.CreateAsync(p2, new CreateTraitRequest { Name = "Weight", Type = "number" });

        var result = await w.Obs.CreateBatchAsync(p2, plant2.PlantId, Req(WithId(Obs.Number(weight2.Id, 9), id)));

        Assert.False(result!.AllReplayed);
        Assert.Equal(2, await w.S.Db.PlantObservations.CountAsync());
    }

    [Fact]
    public async Task CreateAsync_keeps_returning_the_plain_list()
    {
        var w = await NewWorldAsync();
        var list = await w.Obs.CreateAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 5)));
        Assert.Single(list!);
    }

    // ---- sync ----

    [Fact]
    public async Task Sync_saves_valid_items_in_order_and_answers_created()
    {
        var w = await NewWorldAsync();
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();

        var response = await w.Obs.SyncAsync(w.P, Sync(
            Item(a, w.Plant.PlantId, w.Weight.Id, "12.5", on: "2026-12-10"),
            Item(b, w.Other.PlantId, w.Vigour.Id, optionId: w.Vigour.Options[2].Id, on: "2026-12-10")));

        Assert.Equal(new[] { a, b }, response.Results.Select(r => r.ClientId));
        Assert.All(response.Results, r => Assert.Equal("created", r.Status));
        Assert.Equal(12.5m, response.Results[0].Observation!.Value);
        Assert.Equal("High", response.Results[1].Observation!.OptionLabel);
        Assert.Equal(a, response.Results[0].Observation!.ClientId);
        Assert.Equal(0, response.Results[0].SameDayCount);
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_replay_returns_replayed_with_the_stored_row_and_adds_nothing()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        var first = await w.Obs.SyncAsync(w.P, Sync(Item(id, w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10")));

        var again = await w.Obs.SyncAsync(w.P, Sync(Item(id, w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10")));

        Assert.Equal("replayed", again.Results[0].Status);
        Assert.Equal(first.Results[0].Observation!.Id, again.Results[0].Observation!.Id);
        Assert.Equal(1, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_a_mixed_batch_refuses_only_the_bad_items_and_saves_the_rest()
    {
        var w = await NewWorldAsync();
        var replayId = Guid.NewGuid();
        await w.Obs.SyncAsync(w.P, Sync(Item(replayId, w.Plant.PlantId, w.Weight.Id, "1", on: "2026-12-10")));
        var gone = await w.S.FounderAsync(w.P);
        await w.S.Plants.DeleteAsync(w.P, gone.PlantId, true);
        var archived = await w.S.Traits.CreateAsync(w.P, new CreateTraitRequest { Name = "Old", Type = "number" });
        await SetArchivedAsync(w, archived, true);
        var ok = Guid.NewGuid();

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(ok, w.Plant.PlantId, w.Weight.Id, "20", on: "2026-12-10"),                                  // 0 created
            Item(replayId, w.Plant.PlantId, w.Weight.Id, "1", on: "2026-12-10"),                              // 1 replayed
            Item(Guid.NewGuid(), gone.PlantId, w.Weight.Id, "3"),                                              // 2 plant deleted
            Item(Guid.NewGuid(), w.Plant.PlantId, archived.Id, "3"),                                           // 3 trait archived
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "500"),                                         // 4 out of range
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Vigour.Id, optionId: 999999),                              // 5 bad option
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", on: "2030-01-01"),                         // 6 future date
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", source: "ai_suggested"),                   // 7 ai_suggested
            Item(Guid.NewGuid(), w.Plant.PlantId, 424242, "5")))).Results;                                      // 8 no such trait

        Assert.Equal(
            new[] { "created", "replayed", "rejected", "rejected", "rejected", "rejected", "rejected", "rejected", "rejected" },
            r.Select(x => x.Status));
        Assert.Equal(
            new string?[] { null, null, "plant_not_found", "trait_archived", "out_of_range", "invalid_option", "future_date", "invalid_source", "trait_not_found" },
            r.Select(x => x.Code));
        Assert.All(r.Skip(2), x => Assert.False(string.IsNullOrEmpty(x.Message)));
        Assert.Equal("items[2].plantId", r[2].Field);
        Assert.All(r.Skip(2), x => Assert.Null(x.Observation));
        // The two good items are in; nothing else was added.
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_a_plant_or_trait_of_another_project_is_refused_like_one_that_does_not_exist()
    {
        var w = await NewWorldAsync();
        var p2 = await w.S.ProjectAsync("u2", "p2");
        var foreignPlant = await w.S.FounderAsync(p2);
        var foreignTrait = await w.S.Traits.CreateAsync(p2, new CreateTraitRequest { Name = "Theirs", Type = "number" });

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(Guid.NewGuid(), foreignPlant.PlantId, w.Weight.Id, "1"),
            Item(Guid.NewGuid(), w.Plant.PlantId, foreignTrait.Id, "1"),
            Item(Guid.NewGuid(), "no-such-plant", w.Weight.Id, "1")))).Results;

        Assert.Equal(new[] { "plant_not_found", "trait_not_found", "plant_not_found" }, r.Select(x => x.Code));
        Assert.Equal(r[0].Message, r[2].Message.Replace("items[2]", "items[0]"));
        Assert.Equal(0, await w.S.Db.PlantObservations.CountAsync());
    }

    [Fact]
    public async Task Sync_replay_after_the_plant_was_deleted_is_refused_but_after_the_trait_was_archived_or_the_range_tightened_it_is_a_replay()
    {
        var w = await NewWorldAsync();
        var onPlant = Guid.NewGuid();
        var onOther = Guid.NewGuid();
        var onWeight = Guid.NewGuid();
        await w.Obs.SyncAsync(w.P, Sync(
            Item(onPlant, w.Plant.PlantId, w.Weight.Id, "50", on: "2026-12-10"),
            Item(onOther, w.Other.PlantId, w.Vigour.Id, optionId: w.Vigour.Options[0].Id, on: "2026-12-10"),
            Item(onWeight, w.Other.PlantId, w.Weight.Id, "60", on: "2026-12-10")));
        await w.S.Plants.DeleteAsync(w.P, w.Plant.PlantId, true);
        await w.S.Traits.UpdateAsync(w.P, w.Weight.Id, new UpdateTraitRequest { Name = "Weight", Unit = "g", Min = 0, Max = 10 });
        await SetArchivedAsync(w, w.Vigour, true);

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(onPlant, w.Plant.PlantId, w.Weight.Id, "50", on: "2026-12-10"),
            Item(onOther, w.Other.PlantId, w.Vigour.Id, optionId: w.Vigour.Options[0].Id, on: "2026-12-10"),
            Item(onWeight, w.Other.PlantId, w.Weight.Id, "60", on: "2026-12-10")))).Results;

        Assert.Equal(new[] { "rejected", "replayed", "replayed" }, r.Select(x => x.Status));
        Assert.Equal("plant_not_found", r[0].Code);
        Assert.Null(r[0].Observation);
        Assert.NotNull(r[1].Observation);
        Assert.Equal(60m, r[2].Observation!.Value);
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_same_id_with_another_plant_trait_or_value_is_rejected_client_id_conflict_and_the_original_stays()
    {
        var w = await NewWorldAsync();
        var id = Guid.NewGuid();
        await w.Obs.SyncAsync(w.P, Sync(Item(id, w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10")));

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "1"),
            Item(id, w.Plant.PlantId, w.Weight.Id, "6", on: "2026-12-10")))).Results;

        Assert.Equal(new[] { "created", "rejected" }, r.Select(x => x.Status));
        Assert.Equal("client_id_conflict", r[1].Code);
        var stored = await w.S.Db.PlantObservations.SingleAsync(o => o.ClientId == id);
        Assert.Equal(5m, stored.NumericValue);

        foreach (var other in new[]
        {
            Item(id, w.Other.PlantId, w.Weight.Id, "5", on: "2026-12-10"),
            Item(id, w.Plant.PlantId, w.Remarks.Id, "\"x\"", on: "2026-12-10"),
        })
        {
            Assert.Equal("client_id_conflict", (await w.Obs.SyncAsync(w.P, Sync(other))).Results[0].Code);
        }
    }

    [Fact]
    public async Task Sync_same_day_twice_keeps_both_values_and_counts_the_other_one()
    {
        var w = await NewWorldAsync();

        var first = await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10")));
        var second = await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "7", on: "2026-12-10")));

        Assert.Equal(0, first.Results[0].SameDayCount);
        Assert.Equal(1, second.Results[0].SameDayCount);
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_both_in_one_batch_see_each_other()
    {
        var w = await NewWorldAsync();

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10"),
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "7", on: "2026-12-10"),
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "9", on: "2026-12-11")))).Results;

        Assert.Equal(new[] { 1, 1, 0 }, r.Select(x => x.SameDayCount!.Value));
    }

    [Fact]
    public async Task Sync_the_value_tapped_last_is_the_latest_even_when_it_arrives_first()
    {
        var w = await NewWorldAsync();
        var tappedLate = Now.AddHours(-1);
        var tappedEarly = Now.AddHours(-5);

        // The later tap reaches the server first, the earlier one afterwards.
        await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "9", on: "2026-12-14", recordedAt: tappedLate)));
        await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "3", on: "2026-12-14", recordedAt: tappedEarly)));

        var latest = (await w.S.Plants.GetPlantAsync(w.P, w.Plant.PlantId))!.Traits.Single(t => t.TraitId == w.Weight.Id);
        Assert.Equal(9m, latest.Value);
        Assert.Equal(2, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_a_value_tapped_later_than_a_typed_one_on_the_same_day_wins_and_an_earlier_one_loses()
    {
        var w = await NewWorldAsync();
        // A helper typed 14:00 online (12:00 is "now" for the server, so use a clock of its own).
        var online = new ObservationService(w.S.Db, new FixedTime(new DateTimeOffset(2026, 12, 14, 14, 0, 0, TimeSpan.Zero)));
        await online.CreateBatchAsync(w.P, w.Plant.PlantId, Req(Obs.Number(w.Weight.Id, 4, on: "2026-12-14")));
        var sync = new ObservationService(w.S.Db, new FixedTime(new DateTimeOffset(2026, 12, 14, 18, 0, 0, TimeSpan.Zero)));

        // Tapped at 10:00, sent at 18:00: older than the typed 14:00 value, so it must not become the latest.
        await sync.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "8", on: "2026-12-14",
            recordedAt: new DateTimeOffset(2026, 12, 14, 10, 0, 0, TimeSpan.Zero))));

        var latest = (await w.S.Plants.GetPlantAsync(w.P, w.Plant.PlantId))!.Traits.Single(t => t.TraitId == w.Weight.Id);
        Assert.Equal(4m, latest.Value);

        // Tapped at 16:00: newer than the typed value, so it wins.
        await sync.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "6", on: "2026-12-14",
            recordedAt: new DateTimeOffset(2026, 12, 14, 16, 0, 0, TimeSpan.Zero))));
        latest = (await w.S.Plants.GetPlantAsync(w.P, w.Plant.PlantId))!.Traits.Single(t => t.TraitId == w.Weight.Id);
        Assert.Equal(6m, latest.Value);
        Assert.Equal(3, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_a_phone_clock_in_the_future_is_clamped_to_now()
    {
        var w = await NewWorldAsync();

        var r = await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", recordedAt: Now.AddDays(4))));

        Assert.Equal(Now.UtcDateTime, r.Results[0].Observation!.CreatedAt);
        // With no date sent the day follows the clamped time, never a day in the future.
        Assert.Equal(DateOnly.FromDateTime(Now.UtcDateTime), r.Results[0].Observation!.ObservedOn);
    }

    [Fact]
    public async Task Sync_a_phone_clock_years_in_the_past_is_clamped_to_sixty_days_back()
    {
        var w = await NewWorldAsync();

        var r = await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10", recordedAt: new DateTimeOffset(2001, 1, 1, 0, 0, 0, TimeSpan.Zero))));

        Assert.Equal(Now.UtcDateTime.AddDays(-60), r.Results[0].Observation!.CreatedAt);
    }

    [Fact]
    public async Task Sync_a_time_inside_the_window_is_kept_and_a_missing_time_is_now()
    {
        var w = await NewWorldAsync();
        var tapped = Now.AddDays(-3).AddMinutes(-7);

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10", recordedAt: tapped),
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "6", on: "2026-12-10")))).Results;

        Assert.Equal(tapped.UtcDateTime, r[0].Observation!.CreatedAt);
        Assert.Equal(Now.UtcDateTime, r[1].Observation!.CreatedAt);
    }

    [Fact]
    public async Task Sync_a_time_with_an_offset_is_read_as_the_same_instant()
    {
        var w = await NewWorldAsync();
        var tapped = new DateTimeOffset(2026, 12, 13, 18, 30, 0, TimeSpan.FromHours(2));

        var r = await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-13", recordedAt: tapped)));

        Assert.Equal(new DateTime(2026, 12, 13, 16, 30, 0), r.Results[0].Observation!.CreatedAt);
    }

    [Fact]
    public async Task Sync_a_malformed_envelope_is_400_and_applies_nothing()
    {
        var w = await NewWorldAsync();
        var good = Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5");
        var id = Guid.NewGuid();

        var cases = new SyncObservationsRequest[]
        {
            new() { Items = new() },
            Sync(Enumerable.Range(0, 101).Select(_ => Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "1")).ToArray()),
            Sync(good, Item(Guid.Empty, w.Plant.PlantId, w.Weight.Id, "5")),
            Sync(Item(id, w.Plant.PlantId, w.Weight.Id, "5"), Item(id, w.Plant.PlantId, w.Weight.Id, "6")),
            new() { Items = new() { good, null! } },
        };
        foreach (var bad in cases)
        {
            var ex = await Assert.ThrowsAsync<PedigreeException>(() => w.Obs.SyncAsync(w.P, bad));
            Assert.Equal((400, PedigreeCodes.InvalidInput), (ex.StatusCode, ex.Code));
        }
        Assert.Equal(0, await CountAsync(w));
    }

    [Fact]
    public async Task Sync_exactly_100_items_are_accepted()
    {
        var w = await NewWorldAsync();

        var r = await w.Obs.SyncAsync(w.P, Sync(Enumerable.Range(0, 100)
            .Select(i => Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, i.ToString(), on: "2026-12-10")).ToArray()));

        Assert.Equal(100, r.Results.Count);
        Assert.All(r.Results, x => Assert.Equal("created", x.Status));
    }

    [Fact]
    public async Task Sync_a_long_note_or_text_is_refused_for_that_item_only()
    {
        var w = await NewWorldAsync();
        var item = Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5");
        item.Note = Js(new string('n', 501));

        var r = (await w.Obs.SyncAsync(w.P, Sync(item, Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "6")))).Results;

        Assert.Equal(new[] { "rejected", "created" }, r.Select(x => x.Status));
        Assert.Equal("invalid_input", r[0].Code);
    }

    [Fact]
    public async Task Sync_a_rejected_item_retried_after_the_cause_is_fixed_succeeds()
    {
        var w = await NewWorldAsync();
        await SetArchivedAsync(w, w.Weight, true);
        var id = Guid.NewGuid();
        var item = Item(id, w.Plant.PlantId, w.Weight.Id, "5", on: "2026-12-10");

        Assert.Equal("trait_archived", (await w.Obs.SyncAsync(w.P, Sync(item))).Results[0].Code);
        await SetArchivedAsync(w, w.Weight, false);

        Assert.Equal("created", (await w.Obs.SyncAsync(w.P, Sync(item))).Results[0].Status);
    }

    [Fact]
    public async Task Sync_touches_the_project_last_update_once()
    {
        var w = await NewWorldAsync();

        await w.Obs.SyncAsync(w.P, Sync(Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "5")));

        Assert.Equal(Now.UtcDateTime, (await w.S.Db.Projects.AsNoTracking().SingleAsync(p => p.ProjectId == w.P)).LastUpdate);
    }

    // ---- one bad item never wedges the batch ----

    private static SyncObservationItem Raw(Guid id, string plantId, string json)
    {
        var item = System.Text.Json.JsonSerializer.Deserialize<SyncObservationItem>(json)!;
        item.ClientId = id;
        item.PlantId = plantId;
        return item;
    }

    [Fact]
    public async Task Sync_a_lone_surrogate_in_the_text_value_or_the_note_refuses_that_item_and_saves_the_rest()
    {
        var w = await NewWorldAsync();
        var badText = Item(Guid.NewGuid(), w.Plant.PlantId, w.Remarks.Id, "\"x\\ud800y\"");
        var badNote = Raw(Guid.NewGuid(), w.Plant.PlantId, "{\"traitId\":" + w.Weight.Id + ",\"value\":4,\"note\":\"a\\ud800b\"}");
        var good = Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "6", on: "2026-12-10");

        var r = (await w.Obs.SyncAsync(w.P, Sync(badText, good, badNote))).Results;

        Assert.Equal(new[] { "rejected", "created", "rejected" }, r.Select(x => x.Status));
        Assert.Equal("invalid_input", r[0].Code);
        Assert.Equal("invalid_input", r[2].Code);
        Assert.Equal(1, await CountAsync(w));
    }

    [Theory]
    [InlineData("{\"traitId\":\"abc\",\"value\":1}")]
    [InlineData("{\"traitId\":1.5,\"value\":1}")]
    [InlineData("{\"value\":1}")]
    [InlineData("{\"traitId\":TRAIT,\"value\":1,\"note\":42}")]
    [InlineData("{\"traitId\":TRAIT,\"value\":1,\"source\":[1]}")]
    [InlineData("{\"traitId\":TRAIT,\"value\":1,\"observedOn\":\"not a date\"}")]
    [InlineData("{\"traitId\":TRAIT,\"value\":1,\"observedOn\":5}")]
    [InlineData("{\"traitId\":TRAIT,\"value\":1,\"recordedAt\":\"yesterday\"}")]
    [InlineData("{\"traitId\":TRAIT,\"value\":1,\"recordedAt\":12}")]
    [InlineData("{\"traitId\":TRAIT,\"optionId\":\"x\"}")]
    public async Task Sync_a_wrongly_typed_field_refuses_only_that_item(string json)
    {
        var w = await NewWorldAsync();
        var bad = Raw(Guid.NewGuid(), w.Plant.PlantId, json.Replace("TRAIT", w.Weight.Id.ToString()));

        var r = (await w.Obs.SyncAsync(w.P, Sync(bad, Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "6", on: "2026-12-10")))).Results;

        Assert.Equal("rejected", r[0].Status);
        Assert.Equal("invalid_input", r[0].Code);
        Assert.Equal("created", r[1].Status);
        Assert.Equal(1, await CountAsync(w));
    }

    // ---- the clock flag ----

    [Fact]
    public async Task Sync_says_clamped_only_when_the_phone_clock_was_moved()
    {
        var w = await NewWorldAsync();

        var r = (await w.Obs.SyncAsync(w.P, Sync(
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "1", on: "2026-12-10", recordedAt: Now.AddDays(3)),
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "2", on: "2026-12-10", recordedAt: Now.AddDays(-90)),
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "3", on: "2026-12-10", recordedAt: Now.AddHours(-2)),
            Item(Guid.NewGuid(), w.Plant.PlantId, w.Weight.Id, "4", on: "2026-12-10")))).Results;

        Assert.Equal(new bool?[] { true, true, null, null }, r.Select(x => x.Clamped));
    }
}
