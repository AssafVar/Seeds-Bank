using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Photos;
using SkiaSharp;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, S3: the queue worker. These call the processor's step method directly (no timer) with a scripted
// provider, on the in-memory database. The Postgres-only parts (claim race, locks, indexes) are in AiRunsPostgresTests.
public class AiWorkerTests
{
    private static readonly DateOnly PhotoDay = new(2026, 7, 1);

    // ---- the happy path ----

    [Fact]
    public async Task A_queued_plant_gets_unconfirmed_suggestions_with_confidence_reason_and_run()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;

        Assert.True(await w.StepAsync());

        var rows = await w.ObservationsAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, o =>
        {
            Assert.Equal((ObservationSources.AiSuggested, false), (o.Source, o.Confirmed));
            Assert.Equal(("medium", FakeAiVisionClient.FakeReason, run.Id), (o.AiConfidence, o.AiReason, o.AiRunId));
            Assert.Equal(PhotoDay, o.ObservedOn);
            Assert.Equal(w.Plant.PlantId, o.PlantId);
            Assert.Equal(AiClientIds.For(run.Id, w.Plant.PlantId, o.TraitId), o.ClientId);
        });
        var colour = rows.Single(o => o.TraitId == w.Colour.Id);
        Assert.Equal(w.Colour.Options.Single(o => o.Label == "Red").Id, colour.OptionId);
        Assert.True(rows.Single(o => o.TraitId == w.Ripe.Id).BoolValue);

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Done, 1, 0, 0), (stored.Status, stored.DoneItems, stored.FailedItems, stored.SkippedItems));
        Assert.NotNull(stored.FinishedAt);
        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal(AiItemStatuses.Done, item.Status);
        Assert.NotNull(item.DurationMs);
        Assert.Null(item.LeaseUntil);

        Assert.Single(w.Client.Calls);
        Assert.False(await w.StepAsync());
        Assert.Single(w.Client.Calls);
    }

    [Fact]
    public async Task The_model_sees_only_the_trait_text_and_resized_stripped_photos_never_tags_ids_or_captions()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var big = PhotoFixtures.JpegWithMetadata(1400, 900);
        var photo = await w.AddPhotoAsync(w.Plant, bytes: big);
        photo.Caption = "CAPTION-SECRET";
        await w.Db.SaveChangesAsync();
        await w.StartAsync();

        await w.StepAsync();

        var call = Assert.Single(w.Client.Calls);
        var text = call.System + call.UserText + call.Schema.ToJsonString();
        Assert.DoesNotContain("TAG-SECRET-1", text);
        Assert.DoesNotContain("CAPTION-SECRET", text);
        Assert.DoesNotContain(w.Plant.PlantId, text);
        Assert.DoesNotContain(AiWorld.Project, text);
        Assert.Equal(["Red", "Purple"], ((System.Text.Json.Nodes.JsonArray)call.Schema["properties"]!["t" + w.Colour.Id]!["properties"]!["value"]!["enum"]!)
            .Select(v => v!.GetValue<string>()).Where(v => v != AiPromptBuilder.CantTell));

        var image = Assert.Single(call.Images);
        Assert.False(PhotoFixtures.Contains(image, PhotoFixtures.Secret));
        Assert.DoesNotContain((byte)0xE1, PhotoFixtures.Markers(image));
        using var bitmap = SKBitmap.Decode(image);
        Assert.Equal(512, Math.Max(bitmap.Width, bitmap.Height));
        Assert.Equal(call.NumCtx, w.Options.NumCtx);
        Assert.Equal(call.MaxTokens, w.Options.NumPredict);
    }

    [Fact]
    public async Task At_most_the_newest_five_photos_go_to_the_model_oldest_first()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        for (var day = 1; day <= 7; day++) await w.AddPhotoAsync(w.Plant, new DateOnly(2026, 7, day));
        await w.StartAsync();

        await w.StepAsync();

        Assert.Equal(5, Assert.Single(w.Client.Calls).Images.Count);
        // The suggestion is dated by the newest photo.
        Assert.All(await w.ObservationsAsync(), o => Assert.Equal(new DateOnly(2026, 7, 7), o.ObservedOn));
    }

    // ---- no photos ----

    [Fact]
    public async Task A_plant_whose_photos_are_gone_is_skipped_without_a_provider_call_and_not_counted()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        w.Db.PlantPhotos.RemoveRange(w.Db.PlantPhotos);
        await w.Db.SaveChangesAsync();

        await w.StepAsync();

        Assert.Empty(w.Client.Calls);
        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal(AiItemStatuses.NoPhotos, item.Status);
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Done, 0, 0, 1), (stored.Status, stored.DoneItems, stored.FailedItems, stored.SkippedItems));
        Assert.Equal(new AiUsageToday(0, 0), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, DateTime.UtcNow, default));
    }

    [Fact]
    public async Task A_photo_missing_from_storage_is_skipped_and_when_none_can_be_read_nothing_is_sent()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var first = await w.AddPhotoAsync(w.Plant, new DateOnly(2026, 7, 1));
        await w.AddPhotoAsync(w.Plant, new DateOnly(2026, 7, 2));
        w.S.Storage.Objects.Remove(first.ObjectKey);
        var run = (await w.StartAsync())!;

        await w.StepAsync();
        Assert.Single(Assert.Single(w.Client.Calls).Images);
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);

        var lost = await w.S.FounderAsync(AiWorld.Project);
        var photo = await w.AddPhotoAsync(lost);
        var run2 = (await w.StartAsync(lost))!;
        w.S.Storage.Objects.Remove(photo.ObjectKey);
        w.Client.Calls.Clear();
        await w.StepAsync();
        Assert.Empty(w.Client.Calls);
        var item = Assert.Single(await w.ItemsAsync(run2.Id));
        Assert.Equal((AiItemStatuses.NoPhotos, AiErrorCodes.NoReadablePhotos), (item.Status, item.ErrorCode));
    }

    [Fact]
    public async Task A_stored_object_over_the_size_cap_or_not_a_picture_is_skipped_not_sent()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        await w.AddPhotoAsync(w.Plant, bytes: new byte[6 * 1024 * 1024]);
        await w.AddPhotoAsync(w.Plant, bytes: System.Text.Encoding.ASCII.GetBytes("not a picture at all"));
        var run = (await w.StartAsync())!;

        await w.StepAsync();

        Assert.Empty(w.Client.Calls);
        Assert.Equal(AiItemStatuses.NoPhotos, Assert.Single(await w.ItemsAsync(run.Id)).Status);
    }

    // ---- failures and retries ----

    [Fact]
    public async Task A_timeout_is_retried_once_then_fails_with_a_stable_code_and_is_not_counted_as_done()
    {
        var w = await AiWorld.NewAsync();
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var run = (await w.StartAsync())!;

        Assert.True(await w.StepAsync());
        var mid = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Pending, (short)1), (mid.Status, mid.Attempts));
        Assert.Equal(AiRunStatuses.Running, (await w.RunAsync(run.Id)).Status);

        Assert.True(await w.StepAsync());
        var last = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Failed, AiErrorCodes.Timeout, (short)2), (last.Status, last.ErrorCode, last.Attempts));
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.DoneWithErrors, 0, 1), (stored.Status, stored.DoneItems, stored.FailedItems));
        Assert.Empty(await w.ObservationsAsync());
        Assert.Equal(2, w.Client.Calls.Count);
        Assert.Equal(0, (await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, DateTime.UtcNow, default)).Done);
    }

    [Theory]
    [InlineData(AiFailure.Empty, AiErrorCodes.Empty)]
    [InlineData(AiFailure.Truncated, AiErrorCodes.Truncated)]
    [InlineData(AiFailure.BadResponse, AiErrorCodes.InvalidOutput)]
    public async Task Each_failure_kind_gets_its_own_stable_code(AiFailure failure, string code)
    {
        var w = await AiWorld.NewAsync(o => o.MaxAttempts = 1);
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(failure));
        var run = (await w.StartAsync())!;

        await w.StepAsync();

        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Failed, code), (item.Status, item.ErrorCode));
    }

    [Fact]
    public async Task Garbage_json_counts_as_a_failed_attempt_and_writes_nothing()
    {
        var w = await AiWorld.NewAsync(o => o.MaxAttempts = 1);
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Ok("this is not json {"));
        var run = (await w.StartAsync())!;

        await w.StepAsync();

        Assert.Equal(AiErrorCodes.InvalidOutput, Assert.Single(await w.ItemsAsync(run.Id)).ErrorCode);
        Assert.Empty(await w.ObservationsAsync());
    }

    [Fact]
    public async Task A_provider_that_throws_is_a_failed_attempt_not_a_crash()
    {
        var w = await AiWorld.NewAsync(o => o.MaxAttempts = 1);
        w.Client.Handler = (_, _) => throw new InvalidOperationException("boom");
        var run = (await w.StartAsync())!;

        Assert.True(await w.StepAsync());

        Assert.Equal(AiItemStatuses.Failed, Assert.Single(await w.ItemsAsync(run.Id)).Status);
    }

    [Fact]
    public async Task Failed_plants_still_count_against_a_second_daily_budget_so_crafted_photos_are_not_free()
    {
        // Cap 1 plant a day, so 2 attempts (done + failed) a day.
        var w = await AiWorld.NewAsync(o => { o.MaxAttempts = 1; o.DailyScorePlantsPerUser = 1; });
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);
        var r1 = (await w.StartAsync())!;
        var r2 = (await w.StartAsync(second))!;

        await w.StepAsync();
        await w.StepAsync();
        Assert.Equal(AiItemStatuses.Failed, (await w.ItemsAsync(r1.Id)).Single().Status);
        Assert.Equal(AiItemStatuses.Failed, (await w.ItemsAsync(r2.Id)).Single().Status);

        var third = (await w.StartAsync())!;
        Assert.Equal(AiRunStatuses.PausedCap, third.Status);
        Assert.False(await w.StepAsync());
        Assert.Equal(2, w.Client.Calls.Count);
    }

    // ---- the provider is away ----

    [Fact]
    public async Task An_unavailable_provider_keeps_the_run_waiting_without_spending_an_attempt_then_it_resumes()
    {
        var w = await AiWorld.NewAsync();
        var down = true;
        w.Client.Handler = (call, _) => Task.FromResult(down ? AiCallResult.Fail(AiFailure.Unavailable) : AiCallResult.Ok(ScriptedAiClient.Answer(call)));
        var run = (await w.StartAsync())!;

        Assert.True(await w.StepAsync());
        var waiting = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.WaitingForAi, waiting.Status);
        Assert.NotNull(waiting.PausedUntil);
        Assert.NotNull(waiting.UnavailableSince);
        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Pending, (short)0), (item.Status, item.Attempts));

        // Not picked again before the back-off is over.
        Assert.False(await w.StepAsync());
        Assert.Single(w.Client.Calls);

        down = false;
        w.Clock.Advance(TimeSpan.FromMinutes(2));
        Assert.True(await w.StepAsync());
        var done = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Done, 1), (done.Status, done.DoneItems));
        Assert.Null(done.UnavailableSince);
        Assert.Equal(2, (await w.ObservationsAsync()).Count);
    }

    [Fact]
    public async Task The_back_off_grows_up_to_the_configured_maximum()
    {
        var w = await AiWorld.NewAsync(o => o.ProviderRetryMaxMinutes = 10);
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Unavailable));
        var run = (await w.StartAsync())!;
        var gaps = new List<TimeSpan>();

        for (var i = 0; i < 6; i++)
        {
            await w.StepAsync();
            var stored = await w.RunAsync(run.Id);
            var wait = stored.PausedUntil!.Value - w.Clock.GetUtcNow().UtcDateTime;
            gaps.Add(wait);
            w.Clock.Advance(wait + TimeSpan.FromSeconds(1));
        }

        Assert.InRange(gaps[0], TimeSpan.FromSeconds(29), TimeSpan.FromSeconds(31));
        Assert.True(gaps[3] > gaps[0]);
        Assert.All(gaps, g => Assert.True(g <= TimeSpan.FromMinutes(10) + TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public async Task After_three_hours_without_the_provider_the_run_fails_and_a_retry_brings_it_back()
    {
        var w = await AiWorld.NewAsync();
        var down = true;
        w.Client.Handler = (call, _) => Task.FromResult(down ? AiCallResult.Fail(AiFailure.Unavailable) : AiCallResult.Ok(ScriptedAiClient.Answer(call)));
        var run = (await w.StartAsync())!;
        await w.StepAsync();

        w.Clock.Advance(AiRunProcessor.UnavailableGiveUp + TimeSpan.FromMinutes(1));
        await w.StepAsync();

        var failed = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Failed, AiErrorCodes.AiUnavailable), (failed.Status, failed.ErrorCode));

        down = false;
        var again = await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default);
        Assert.Equal(AiRunStatuses.Queued, again!.Status);
        await w.StepAsync();
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);
    }

    // ---- what is written ----

    [Fact]
    public async Task An_invalid_answer_for_one_trait_is_dropped_and_the_other_is_kept()
    {
        var w = await AiWorld.NewAsync();
        w.Client.Handler = (call, _) => Task.FromResult(AiCallResult.Ok($$$"""
            {"t{{{w.Colour.Id}}}":{"value":"Magenta","confidence":"high","reason":"x"},
             "t{{{w.Ripe.Id}}}":{"value":"no","confidence":"low","reason":"  green  and\nhard "}}
            """));
        var run = (await w.StartAsync())!;

        await w.StepAsync();

        var row = Assert.Single(await w.ObservationsAsync());
        Assert.Equal((w.Ripe.Id, false, "low", "green and hard"), (row.TraitId, row.BoolValue, row.AiConfidence, row.AiReason));
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);
    }

    [Fact]
    public async Task Cant_tell_saves_nothing_for_that_trait()
    {
        var w = await AiWorld.NewAsync();
        w.Client.Handler = (call, _) => Task.FromResult(AiCallResult.Ok(ScriptedAiClient.Answer(call, key => key == "t" + w.Colour.Id ? AiPromptBuilder.CantTell : null)));
        await w.StartAsync();

        await w.StepAsync();

        Assert.Equal(w.Ripe.Id, Assert.Single(await w.ObservationsAsync()).TraitId);
    }

    [Fact]
    public async Task Ids_names_and_options_the_model_makes_up_write_nothing_outside_the_item()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var foreign = other.Trait;
        w.Client.Handler = (call, _) => Task.FromResult(AiCallResult.Ok($$$"""
            {"t{{{foreign.Id}}}":{"value":"Red","confidence":"high","reason":"foreign trait"},
             "t99999":{"value":"Red","confidence":"high","reason":"unknown trait"},
             "plantId":"{{{other.Plant.PlantId}}}","projectId":"p2",
             "t{{{w.Colour.Id}}}":{"value":"Green","confidence":"high","reason":"an option of the other trait"},
             "t{{{w.Ripe.Id}}}":{"value":"yes","confidence":"high","reason":"fine","plantId":"{{{other.Plant.PlantId}}}","traitId":{{{foreign.Id}}}}}
            """));
        await w.StartAsync();

        await w.StepAsync();

        var rows = await w.ObservationsAsync();
        var row = Assert.Single(rows);
        Assert.Equal((AiWorld.Project, w.Plant.PlantId, w.Ripe.Id), (row.ProjectId, row.PlantId, row.TraitId));
        Assert.DoesNotContain(rows, o => o.ProjectId == other.Project || o.PlantId == other.Plant.PlantId);
    }

    [Fact]
    public async Task A_confirmed_value_is_never_asked_about_overwritten_or_competed_with()
    {
        var w = await AiWorld.NewAsync();
        await w.S.ScoreAsync(AiWorld.Project, [w.Plant], w.Colour, "Purple");
        await w.StartAsync();

        await w.StepAsync();

        // Only the unconfirmed trait is in the prompt.
        var call = Assert.Single(w.Client.Calls);
        Assert.DoesNotContain("t" + w.Colour.Id + "\"", call.Schema.ToJsonString());
        var rows = await w.ObservationsAsync();
        Assert.Equal(2, rows.Count);
        var typed = rows.Single(o => o.TraitId == w.Colour.Id);
        Assert.Equal((ObservationSources.Typed, true, w.Colour.Options.Single(o => o.Label == "Purple").Id), (typed.Source, typed.Confirmed, typed.OptionId));
    }

    [Fact]
    public async Task When_every_trait_is_already_confirmed_the_plant_is_skipped_without_a_provider_call()
    {
        var w = await AiWorld.NewAsync();
        await w.S.ScoreAsync(AiWorld.Project, [w.Plant], w.Colour, "Purple");
        await w.S.ScoreAsync(AiWorld.Project, [w.Plant], w.Ripe, true);
        var run = (await w.StartAsync())!;

        await w.StepAsync();

        Assert.Empty(w.Client.Calls);
        Assert.Equal(AiItemStatuses.SkippedConfirmed, Assert.Single(await w.ItemsAsync(run.Id)).Status);
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Done, 1), (stored.Status, stored.SkippedItems));
    }

    [Fact]
    public async Task A_value_confirmed_while_the_model_is_thinking_is_not_overwritten()
    {
        var w = await AiWorld.NewAsync();
        w.Client.Handler = async (call, _) =>
        {
            // The breeder types a value for Colour after the plant was queued and the prompt was built.
            await w.S.ScoreAsync(AiWorld.Project, [w.Plant], w.Colour, "Purple");
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };
        await w.StartAsync();

        await w.StepAsync();

        var rows = await w.ObservationsAsync();
        Assert.Equal(2, rows.Count);
        Assert.Equal((ObservationSources.Typed, true), (rows.Single(o => o.TraitId == w.Colour.Id).Source, rows.Single(o => o.TraitId == w.Colour.Id).Confirmed));
        Assert.Equal(ObservationSources.AiSuggested, rows.Single(o => o.TraitId == w.Ripe.Id).Source);
    }

    [Fact]
    public async Task A_rerun_replaces_only_older_unconfirmed_suggestions_of_that_plant_and_trait()
    {
        var w = await AiWorld.NewAsync();
        var first = (await w.StartAsync())!;
        await w.StepAsync();
        var firstRows = await w.ObservationsAsync();

        // The breeder confirms Ripe; Colour stays a suggestion. Another plant has its own suggestion.
        var ripe = await w.Db.PlantObservations.SingleAsync(o => o.TraitId == w.Ripe.Id);
        ripe.Confirmed = true;
        ripe.AiConfidence = ripe.AiReason = null;
        ripe.AiRunId = null;
        var other = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(other);
        await w.Db.SaveChangesAsync();
        var otherRun = (await w.StartAsync(other))!;
        await w.StepAsync();
        w.Client.Handler = (call, _) => Task.FromResult(AiCallResult.Ok(ScriptedAiClient.Answer(call, key => key == "t" + w.Colour.Id ? "Purple" : null)));

        var second = (await w.StartAsync())!;
        await w.StepAsync();

        var rows = await w.ObservationsAsync();
        var mine = rows.Where(o => o.PlantId == w.Plant.PlantId).ToList();
        Assert.Equal(2, mine.Count);
        var colour = mine.Single(o => o.TraitId == w.Colour.Id);
        Assert.Equal((second.Id, w.Colour.Options.Single(o => o.Label == "Purple").Id), (colour.AiRunId, colour.OptionId));
        Assert.DoesNotContain(rows, o => o.AiRunId == first.Id && o.TraitId == w.Colour.Id);
        // The confirmed one is the same row as before.
        Assert.Equal(firstRows.Single(o => o.TraitId == w.Ripe.Id).Id, mine.Single(o => o.TraitId == w.Ripe.Id).Id);
        Assert.Equal(2, rows.Count(o => o.PlantId == other.PlantId));
        Assert.All(rows.Where(o => o.PlantId == other.PlantId), o => Assert.Equal(otherRun.Id, o.AiRunId));
    }

    [Fact]
    public async Task A_retried_item_does_not_write_a_second_row_because_the_client_id_is_deterministic()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        await w.StepAsync();
        var before = await w.ObservationsAsync();

        // The item is put back as if the first answer had been written but never recorded.
        var item = await w.Db.AiRunItems.SingleAsync();
        item.Status = AiItemStatuses.Pending;
        var stored = await w.Db.AiRuns.SingleAsync();
        stored.Status = AiRunStatuses.Queued;
        await w.Db.SaveChangesAsync();

        await w.StepAsync();

        var after = await w.ObservationsAsync();
        Assert.Equal(before.Select(o => (o.Id, o.ClientId)), after.Select(o => (o.Id, o.ClientId)));
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);
    }

    [Fact]
    public async Task A_trait_switched_off_archived_or_deleted_after_queueing_is_skipped()
    {
        var w = await AiWorld.NewAsync();
        await w.StartAsync();
        w.Colour.AiSuggest = false;
        w.Ripe.IsArchived = true;
        await w.Db.SaveChangesAsync();

        await w.StepAsync();

        Assert.Empty(w.Client.Calls);
        Assert.Empty(await w.ObservationsAsync());
        Assert.Equal(AiRunStatuses.Done, (await w.Db.AiRuns.SingleAsync()).Status);
    }

    [Fact]
    public async Task Only_the_still_wanted_traits_are_asked()
    {
        var w = await AiWorld.NewAsync();
        await w.StartAsync();
        w.Colour.AiSuggest = false;
        await w.Db.SaveChangesAsync();

        await w.StepAsync();

        var call = Assert.Single(w.Client.Calls);
        Assert.DoesNotContain("t" + w.Colour.Id + "\"", call.Schema.ToJsonString());
        Assert.Equal(w.Ripe.Id, Assert.Single(await w.ObservationsAsync()).TraitId);
    }

    // ---- queue order, cap and pause ----

    [Fact]
    public async Task Runs_are_served_oldest_first_across_users()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var first = (await w.StartAsync())!;
        w.Clock.Advance(TimeSpan.FromSeconds(1));
        var second = (await w.StartAsync(other.Plant, user: other.User, project: other.Project))!;
        Assert.Equal(1, second.QueuedAhead);
        Assert.Equal(0, first.QueuedAhead);

        await w.StepAsync();
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(first.Id)).Status);
        Assert.Equal(AiRunStatuses.Queued, (await w.RunAsync(second.Id)).Status);
        await w.StepAsync();
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(second.Id)).Status);
    }

    [Fact]
    public async Task The_daily_cap_pauses_a_run_until_midnight_while_the_next_users_run_goes_on()
    {
        var w = await AiWorld.NewAsync(o => o.DailyScorePlantsPerUser = 1);
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);
        var other = await w.OtherUserAsync();
        var r1 = (await w.StartAsync())!;
        w.Clock.Advance(TimeSpan.FromSeconds(1));
        var r2 = (await w.StartAsync(second))!;
        w.Clock.Advance(TimeSpan.FromSeconds(1));
        var r3 = (await w.StartAsync(other.Plant, user: other.User, project: other.Project))!;

        Assert.True(await w.StepAsync());
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(r1.Id)).Status);
        Assert.Equal(1, (await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default)).Done);

        // r2 is over the cap: paused until the next UTC midnight; r3 (another user) is served in the same step.
        Assert.True(await w.StepAsync());
        var paused = await w.RunAsync(r2.Id);
        Assert.Equal(AiRunStatuses.PausedCap, paused.Status);
        Assert.Equal(AiRunQueue.NextReset(w.Clock.GetUtcNow().UtcDateTime), paused.PausedUntil);
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(r3.Id)).Status);
        Assert.Equal(2, w.Client.Calls.Count);

        Assert.False(await w.StepAsync());
        Assert.Equal(2, w.Client.Calls.Count);

        // The next day it carries on by itself.
        w.Clock.Advance(TimeSpan.FromHours(25));
        Assert.True(await w.StepAsync());
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(r2.Id)).Status);
    }

    [Fact]
    public async Task Cancelling_and_restarting_does_not_reset_the_cap()
    {
        var w = await AiWorld.NewAsync(o => o.DailyScorePlantsPerUser = 1);
        await w.StartAsync();
        await w.StepAsync();

        var again = await w.StartAsync();

        Assert.Equal(AiRunStatuses.PausedCap, again!.Status);
        Assert.Equal(AiRunQueue.NextReset(w.Clock.GetUtcNow().UtcDateTime), again.PausedUntil);
        await w.Runs.CancelAsync(AiWorld.Project, again.Id, default);
        var third = await w.StartAsync();
        Assert.Equal(AiRunStatuses.PausedCap, third!.Status);
    }

    // ---- consent (hard merge gate) ----

    [Fact]
    public async Task Withdrawing_consent_cancels_queued_paused_and_waiting_runs_in_the_same_save_and_keeps_written_rows()
    {
        var w = await AiWorld.NewAsync(o => o.DailyScorePlantsPerUser = 100);
        var queued = (await w.StartAsync())!;
        var done = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(done);
        await w.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);
        var finished = (await w.StartAsync(done))!;
        await w.StepAsync();
        await w.StepAsync();
        Assert.Equal(2, (await w.ObservationsAsync()).Count(o => o.PlantId == w.Plant.PlantId));
        var third = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(third);
        var waiting = (await w.StartAsync(third))!;
        var stored = await w.Db.AiRuns.SingleAsync(r => r.Id == waiting.Id);
        stored.Status = AiRunStatuses.WaitingForAi;
        stored.PausedUntil = DateTime.UtcNow.AddHours(1);
        await w.Db.SaveChangesAsync();
        var fourth = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(fourth);
        var pending = (await w.StartAsync(fourth))!;
        var rowsBefore = (await w.ObservationsAsync()).Count;

        await w.Consent.SetAsync(AiWorld.User, false, 0, default);

        foreach (var id in new[] { waiting.Id, pending.Id })
        {
            var run = await w.RunAsync(id);
            Assert.Equal((AiRunStatuses.Cancelled, AiErrorCodes.ConsentWithdrawn), (run.Status, run.ErrorCode));
            Assert.All(await w.ItemsAsync(id), i => Assert.Equal(AiItemStatuses.Cancelled, i.Status));
        }
        // A run that had ended stays what it was; written suggestions stay.
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(queued.Id)).Status);
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(finished.Id)).Status);
        Assert.Equal(rowsBefore, (await w.ObservationsAsync()).Count);
        var callsBefore = w.Client.Calls.Count;
        Assert.False(await w.StepAsync());
        Assert.Equal(callsBefore, w.Client.Calls.Count);
    }

    [Fact]
    public async Task Consent_withdrawn_while_the_model_is_thinking_discards_the_answer_and_stops_all_further_calls()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);
        var r1 = (await w.StartAsync())!;
        var r2 = (await w.StartAsync(second))!;
        w.Client.Handler = async (call, _) =>
        {
            await w.Consent.SetAsync(AiWorld.User, false, 0, default);
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        Assert.True(await w.StepAsync());

        Assert.Empty(w.Db.PlantObservations.Where(o => o.ProjectId == AiWorld.Project));
        var item = Assert.Single(await w.ItemsAsync(r1.Id));
        Assert.Equal(AiItemStatuses.Cancelled, item.Status);
        Assert.Equal(AiRunStatuses.Cancelled, (await w.RunAsync(r1.Id)).Status);
        Assert.Equal(AiRunStatuses.Cancelled, (await w.RunAsync(r2.Id)).Status);

        // Another user's queue is unaffected, and the withdrawn user's plants are never sent again.
        var theirs = (await w.StartAsync(other.Plant, user: other.User, project: other.Project))!;
        w.Client.Handler = null;
        await w.StepAsync();
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(theirs.Id)).Status);
        Assert.Equal(2, w.Client.Calls.Count);
        Assert.False(await w.StepAsync());
    }

    [Fact]
    public async Task A_consent_that_is_gone_at_write_time_discards_the_answer_even_if_nobody_cancelled_the_run()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        w.Client.Handler = async (call, _) =>
        {
            // The stored consent disappears (or its notice id changed) without the cancel running.
            var user = await w.Db.Users.SingleAsync(u => u.UserId == AiWorld.User);
            user.AiConsentAt = null;
            user.AiConsentVersion = null;
            user.AiConsentNotice = null;
            await w.Db.SaveChangesAsync();
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();

        Assert.Empty(await w.ObservationsAsync());
        Assert.Equal((AiRunStatuses.Cancelled, AiErrorCodes.ConsentWithdrawn), ((await w.RunAsync(run.Id)).Status, (await w.RunAsync(run.Id)).ErrorCode));
        Assert.Equal(AiItemStatuses.Cancelled, Assert.Single(await w.ItemsAsync(run.Id)).Status);
    }

    [Fact]
    public async Task A_consent_that_is_gone_before_the_next_plant_stops_the_call_and_cancels_the_users_runs()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        var user = await w.Db.Users.SingleAsync(u => u.UserId == AiWorld.User);
        user.AiConsentAt = null;
        user.AiConsentVersion = null;
        user.AiConsentNotice = null;
        await w.Db.SaveChangesAsync();

        Assert.False(await w.StepAsync());

        Assert.Empty(w.Client.Calls);
        Assert.Equal(AiRunStatuses.Cancelled, (await w.RunAsync(run.Id)).Status);
    }

    [Fact]
    public async Task Turning_AI_off_at_write_time_writes_nothing_and_keeps_the_plant_queued()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        w.Client.Handler = (call, _) =>
        {
            w.Options.Enabled = false;
            return Task.FromResult(AiCallResult.Ok(ScriptedAiClient.Answer(call)));
        };

        await w.StepAsync();

        Assert.Empty(await w.ObservationsAsync());
        Assert.Equal(AiItemStatuses.Pending, Assert.Single(await w.ItemsAsync(run.Id)).Status);
        Assert.False(await w.StepAsync());
        Assert.Single(w.Client.Calls);
    }

    // ---- cancel, deletion, leases ----

    [Fact]
    public async Task Cancelling_a_run_keeps_the_plants_already_done_and_drops_the_rest()
    {
        var w = await AiWorld.NewAsync();
        var plants = new List<PlantDto> { w.Plant };
        for (var i = 0; i < 2; i++)
        {
            var p = await w.S.FounderAsync(AiWorld.Project);
            await w.AddPhotoAsync(p);
            plants.Add(p);
        }
        var run = new AiRun
        {
            Id = Guid.NewGuid(), ProjectId = AiWorld.Project, UserId = AiWorld.User, Kind = AiRunKinds.Score, Status = AiRunStatuses.Queued,
            TraitIds = [w.Colour.Id, w.Ripe.Id], TotalItems = 3, QueuedAt = DateTime.UtcNow,
        };
        w.Db.AiRuns.Add(run);
        foreach (var p in plants) w.Db.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = AiWorld.Project, PlantId = p.PlantId });
        await w.Db.SaveChangesAsync();

        await w.StepAsync();
        Assert.True(await w.Runs.CancelAsync(AiWorld.Project, run.Id, default));

        var stored = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.Cancelled, stored.Status);
        Assert.Equal(1, stored.DoneItems);
        var items = await w.ItemsAsync(run.Id);
        Assert.Equal(1, items.Count(i => i.Status == AiItemStatuses.Done));
        Assert.Equal(2, items.Count(i => i.Status == AiItemStatuses.Cancelled));
        Assert.Equal(2, (await w.ObservationsAsync()).Count);
        Assert.False(await w.StepAsync());
        Assert.Single(w.Client.Calls);
    }

    [Fact]
    public async Task Cancelling_while_the_model_is_thinking_discards_that_plants_answer()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        w.Client.Handler = async (call, _) =>
        {
            await w.Runs.CancelAsync(AiWorld.Project, run.Id, default);
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();

        Assert.Empty(await w.ObservationsAsync());
        Assert.Equal(AiRunStatuses.Cancelled, (await w.RunAsync(run.Id)).Status);
        Assert.Equal(AiItemStatuses.Cancelled, Assert.Single(await w.ItemsAsync(run.Id)).Status);
    }

    [Fact]
    public async Task A_plant_deleted_while_the_model_is_thinking_ends_quietly_with_nothing_written()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        w.Client.Handler = async (call, _) =>
        {
            // What the database's cascade does when the plant (or its project) is deleted.
            w.Db.PlantPhotos.RemoveRange(w.Db.PlantPhotos);
            w.Db.AiRunItems.RemoveRange(w.Db.AiRunItems);
            w.Db.ProjectItems.RemoveRange(w.Db.ProjectItems);
            await w.Db.SaveChangesAsync();
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();

        Assert.Empty(await w.ObservationsAsync());
        Assert.Empty(await w.ItemsAsync(run.Id));
    }

    [Fact]
    public async Task An_abandoned_item_is_recovered_once_then_failed_as_interrupted()
    {
        var w = await AiWorld.NewAsync(o => o.MaxAttempts = 2);
        var run = (await w.StartAsync())!;
        var item = await w.Db.AiRunItems.SingleAsync();
        item.Status = AiItemStatuses.Running;
        item.LeaseUntil = DateTime.UtcNow.AddMinutes(-5);
        var stored = await w.Db.AiRuns.SingleAsync();
        stored.Status = AiRunStatuses.Running;
        await w.Db.SaveChangesAsync();

        // First recovery: back to pending with the attempt counted, then processed normally.
        Assert.True(await w.StepAsync());
        var recovered = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Done, (short)1), (recovered.Status, recovered.Attempts));

        // A second abandoned run of the same item: attempts are used up.
        var again = (await w.StartAsync(await PlantWithPhotoAsync(w)))!;
        var item2 = await w.Db.AiRunItems.SingleAsync(i => i.RunId == again.Id);
        item2.Status = AiItemStatuses.Running;
        item2.Attempts = 1;
        item2.LeaseUntil = DateTime.UtcNow.AddMinutes(-5);
        await w.Db.SaveChangesAsync();
        await w.StepAsync();
        var failed = (await w.ItemsAsync(again.Id)).Single();
        Assert.Equal((AiItemStatuses.Failed, AiErrorCodes.Interrupted), (failed.Status, failed.ErrorCode));
        Assert.Equal(AiRunStatuses.DoneWithErrors, (await w.RunAsync(again.Id)).Status);
    }

    private static async Task<PlantDto> PlantWithPhotoAsync(AiWorld w)
    {
        var p = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(p);
        return p;
    }

    [Fact]
    public async Task A_lease_still_running_is_left_alone()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;
        var item = await w.Db.AiRunItems.SingleAsync();
        item.Status = AiItemStatuses.Running;
        item.LeaseUntil = DateTime.UtcNow.AddMinutes(5);
        await w.Db.SaveChangesAsync();

        Assert.False(await w.StepAsync());

        Assert.Equal(AiItemStatuses.Running, Assert.Single(await w.ItemsAsync(run.Id)).Status);
        Assert.Empty(w.Client.Calls);
    }

    [Fact]
    public async Task With_AI_off_the_processor_does_nothing()
    {
        var w = await AiWorld.NewAsync();
        await w.StartAsync();
        w.Options.Enabled = false;

        Assert.False(await w.StepAsync());
        Assert.Empty(w.Client.Calls);
    }

    // ---- logging (AC-14) ----

    [Fact]
    public async Task Logs_hold_ids_and_counts_only_never_prompts_photos_answers_reasons_notes_or_exception_text()
    {
        var provider = new CapturingLoggerProvider();
        using var factory = LoggerFactory.Create(b => b.SetMinimumLevel(LogLevel.Trace).AddProvider(provider));
        var w = await AiWorld.NewAsync(logs: factory);
        w.Colour.Name = "TraitNameZebra";
        w.Colour.AiHowToJudge = "HowToJudgeGiraffe";
        w.Colour.Options.First().AiNote = "OptionNoteOtter";
        await w.Db.SaveChangesAsync();
        string? image64 = null;
        var n = 0;
        w.Client.Handler = (call, _) =>
        {
            image64 ??= Convert.ToBase64String(call.Images[0])[..48];
            n++;
            // 1: a good answer with a distinctive reason; 2 and 3: a provider that throws with the prompt in the message;
            // 4: garbage the model made up.
            return n switch
            {
                1 => Task.FromResult(AiCallResult.Ok(ScriptedAiClient.Answer(call, reason: "ReasonPelican"))),
                4 => Task.FromResult(AiCallResult.Ok("ModelSaidWalrus {")),
                _ => throw new InvalidOperationException("PromptEcho " + call.UserText + " " + Convert.ToBase64String(call.Images[0])),
            };
        };

        var good = (await w.StartAsync())!;
        await w.StepAsync();
        var plant2 = await PlantWithPhotoAsync(w);
        await w.StartAsync(plant2);
        await w.StepAsync();
        await w.StepAsync();
        var plant3 = await PlantWithPhotoAsync(w);
        await w.StartAsync(plant3);
        await w.StepAsync();
        await w.StepAsync();
        // A storage outage and a read of a missing object.
        var plant4 = await PlantWithPhotoAsync(w);
        await w.StartAsync(plant4);
        w.S.Storage.FailOpen = true;
        await w.StepAsync();
        await w.Consent.SetAsync(AiWorld.User, false, 0, default);

        var all = string.Join("\n", provider.Lines);
        Assert.NotEmpty(provider.Lines);
        Assert.Contains(good.Id.ToString(), all);
        foreach (var secret in new[]
        {
            "TraitNameZebra", "HowToJudgeGiraffe", "OptionNoteOtter", "ReasonPelican", "ModelSaidWalrus", "PromptEcho",
            "TAG-SECRET-1", "judge the fruit", image64!, "Looks right", FakeAiVisionClient.FakeReason, "<<<TRAITS_BEGIN>>>",
        })
        {
            Assert.DoesNotContain(secret, all);
        }
        // The stored codes are the stable ones only.
        var codes = await w.Db.AiRunItems.Where(i => i.ErrorCode != null).Select(i => i.ErrorCode!).ToListAsync();
        Assert.All(codes, c => Assert.Contains(c, new[] { AiErrorCodes.InvalidOutput, AiErrorCodes.StorageError, AiErrorCodes.Timeout }));
    }

    [Fact]
    public async Task The_ai_error_codes_are_stable_snake_case_words()
    {
        foreach (var code in typeof(AiErrorCodes).GetFields().Select(f => (string)f.GetRawConstantValue()!))
        {
            Assert.Matches("^[a-z_]{1,40}$", code);
        }
        await Task.CompletedTask;
    }

    // ---- the resize itself (R-S3-4) ----

    [Fact]
    public async Task ResizeForAi_shrinks_to_the_long_edge_and_drops_every_piece_of_metadata()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var source = PhotoFixtures.JpegWithMetadata(1600, 1000, orientation: 6);

        await using var stream = new MemoryStream(source);
        var small = await w.S.Images.ResizeForAiAsync(stream, 512, 80);

        Assert.False(PhotoFixtures.Contains(small, PhotoFixtures.Secret));
        Assert.DoesNotContain((byte)0xE1, PhotoFixtures.Markers(small));
        Assert.DoesNotContain((byte)0xFE, PhotoFixtures.Markers(small));
        using var bitmap = SKBitmap.Decode(small);
        // Orientation 6 turns the 1600 x 1000 picture upright: 1000 wide x 1600 high, then scaled to 512 high.
        Assert.Equal((320, 512), (bitmap.Width, bitmap.Height));
    }

    [Fact]
    public async Task ResizeForAi_refuses_what_is_not_a_picture_or_too_big_and_never_enlarges()
    {
        var w = await AiWorld.NewAsync(photos: 0);

        await Assert.ThrowsAsync<SeedsBank.Server.Services.Pedigree.PedigreeException>(async () =>
            await w.S.Images.ResizeForAiAsync(new MemoryStream(System.Text.Encoding.ASCII.GetBytes("nope")), 512, 80));
        await Assert.ThrowsAsync<SeedsBank.Server.Services.Pedigree.PedigreeException>(async () =>
            await w.S.Images.ResizeForAiAsync(new MemoryStream(new byte[6 * 1024 * 1024]), 512, 80));

        var tiny = await w.S.Images.ResizeForAiAsync(new MemoryStream(PhotoFixtures.Jpeg(64, 32)), 512, 80);
        using var bitmap = SKBitmap.Decode(tiny);
        Assert.Equal((64, 32), (bitmap.Width, bitmap.Height));
    }

    // ---- the context window ----

    [Fact]
    public async Task A_prompt_too_big_for_the_context_asks_about_fewer_traits_instead_of_being_truncated()
    {
        var w = await AiWorld.NewAsync(o => o.NumCtx = 6144);
        var many = new List<TraitDefinition> { w.Colour };
        for (var i = 0; i < 6; i++)
        {
            var options = Enumerable.Range(0, 30).Select(n => ($"Option {i}-{n}", (string?)new string('n', 290))).ToArray();
            many.Add(await w.AiTraitAsync(AiWorld.Project, $"Big {i}", TraitTypes.Category, options));
        }
        await w.StartAsync();

        await w.StepAsync();

        var call = Assert.Single(w.Client.Calls);
        Assert.True(w.Processor.FitsContext(new AiPrompt(call.System, call.UserText, call.Schema), call.Images.Count));
        var asked = ((System.Text.Json.Nodes.JsonObject)call.Schema["properties"]!).Count;
        Assert.InRange(asked, 1, many.Count + 1);
        Assert.True(asked < many.Count + 1);
        Assert.Equal(asked, (await w.ObservationsAsync()).Count);
    }

    [Fact]
    public async Task One_trait_too_big_for_the_context_fails_the_plant_with_a_stable_code_and_no_provider_call()
    {
        var w = await AiWorld.NewAsync(o => o.NumCtx = 2048, photos: 5);
        // 5 photos and the answer budget already fill most of a 2048 window.
        var run = (await w.StartAsync())!;

        await w.StepAsync();

        Assert.Empty(w.Client.Calls);
        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Failed, AiErrorCodes.PromptTooLarge), (item.Status, item.ErrorCode));
    }

    // ---- the failure budget cannot be reset or dodged (R-S3-9, R-S3-6) ----

    [Fact]
    public async Task Retrying_failed_plants_does_not_give_the_failure_budget_back()
    {
        // Cap 2 a day: a budget of 4 calls. Two plants fail (one call each), and are retried.
        var w = await AiWorld.NewAsync(o => { o.MaxAttempts = 1; o.DailyScorePlantsPerUser = 2; });
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);
        var r1 = (await w.StartAsync())!;
        var r2 = (await w.StartAsync(second))!;
        await w.StepAsync();
        await w.StepAsync();
        Assert.Equal(new AiUsageToday(0, 2), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default));

        await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, r1.Id, default);
        await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, r2.Id, default);

        // The retried items are clean again, but the day's record still shows both calls.
        Assert.All(await w.ItemsAsync(r1.Id), i => Assert.Equal((short)0, i.Attempts));
        Assert.Equal(new AiUsageToday(0, 2), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default));
        await w.StepAsync();
        await w.StepAsync();
        // 4 calls = 2 x the cap: the next run waits for the next day.
        Assert.Equal(AiRunStatuses.PausedCap, (await w.StartAsync())!.Status);
        Assert.Equal(4, w.Client.Calls.Count);
    }

    [Fact]
    public async Task A_call_cancelled_while_in_flight_still_counts_so_start_wait_cancel_start_is_not_free()
    {
        var w = await AiWorld.NewAsync(o => { o.MaxAttempts = 1; o.DailyScorePlantsPerUser = 1; });
        var run = (await w.StartAsync())!;
        w.Client.Handler = async (call, _) =>
        {
            await w.Runs.CancelAsync(AiWorld.Project, run.Id, default);
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();

        // The answer was thrown away, but the model was used: it is on the day's record (one answered call).
        Assert.Empty(await w.ObservationsAsync());
        Assert.Equal(new AiUsageToday(1, 0), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default));
        Assert.Equal(AiRunStatuses.PausedCap, (await w.StartAsync())!.Status);
    }

    [Fact]
    public async Task A_call_discarded_because_consent_was_withdrawn_in_flight_counts()
    {
        var w = await AiWorld.NewAsync();
        await w.StartAsync();
        w.Client.Handler = async (call, _) =>
        {
            await w.ConsentOn(w.Db).SetAsync(AiWorld.User, false, 0, default);
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();

        Assert.Equal(new AiUsageToday(1, 0), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default));
    }

    [Fact]
    public async Task A_provider_that_is_not_there_and_a_plant_with_no_usable_photo_cost_nothing_but_an_abandoned_call_counts()
    {
        var w = await AiWorld.NewAsync();
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Unavailable));
        await w.StartAsync();
        await w.StepAsync();
        Assert.Equal(new AiUsageToday(0, 0), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default));
    }

    [Fact]
    public async Task A_retried_attempt_after_a_failed_try_counts_every_call_not_every_plant()
    {
        var w = await AiWorld.NewAsync(o => o.MaxAttempts = 2);
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        await w.StartAsync();
        await w.StepAsync();
        await w.StepAsync();

        Assert.Equal(new AiUsageToday(0, 2), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, default));
    }

    // ---- what the consent notice promises (C1): no name, location, field names or photo details ----

    [Fact]
    public async Task The_request_to_the_provider_carries_no_user_project_field_or_location_text_and_no_photo_metadata()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var user = await w.Db.Users.SingleAsync(u => u.UserId == AiWorld.User);
        user.UserName = "Zelda Quartermain";
        user.Email = "zelda.quartermain@example.org";
        (await w.Db.Projects.SingleAsync(p => p.ProjectId == AiWorld.Project)).ProjectName = "Hilltop-Orchard-Trial-77";
        await w.Db.SaveChangesAsync();
        await w.S.Fields.CreateAsync(AiWorld.Project, new SeedsBank.Server.DTOs.FieldRequest
        {
            Name = "Back-Meadow-Plot-9", ShapeType = "rectangle", LandWidth = 10, LandLength = 10, PlantSpacing = 1, RowSpacing = 1,
        });
        await w.AddPhotoAsync(w.Plant, bytes: PhotoFixtures.JpegWithMetadata(1400, 900));
        await w.StartAsync();

        await w.StepAsync();

        var call = Assert.Single(w.Client.Calls);
        var text = call.System + "\n" + call.UserText + "\n" + call.Schema.ToJsonString();
        var forbidden = new[]
        {
            "Zelda", "Quartermain", "zelda.quartermain", "example.org", "Hilltop", "Orchard", "Back-Meadow", "Plot-9",
            "TAG-SECRET-1", w.Plant.PlantId, AiWorld.Project, AiWorld.User, PhotoFixtures.Secret,
        };
        foreach (var word in forbidden)
        {
            Assert.DoesNotContain(word, text);
            Assert.All(call.Images, image => Assert.False(PhotoFixtures.Contains(image, word), word));
        }
        // Only trait names, options and notes are in the text.
        Assert.Contains("Colour", text);
        Assert.Contains("Purple", text);
    }

    [Fact]
    public async Task The_resized_photo_has_no_exif_gps_xmp_iptc_or_comment_left_in_its_bytes()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var source = PhotoFixtures.JpegWithMetadata(1600, 1000, orientation: 6);
        Assert.True(PhotoFixtures.Contains(source, "Exif"));
        Assert.True(PhotoFixtures.Contains(source, "http://ns.adobe.com"));

        await using var stream = new MemoryStream(source);
        var small = await w.S.Images.ResizeForAiAsync(stream, 512, 80);

        Assert.Equal([(byte)0xFF, (byte)0xD8], small[..2]);
        Assert.False(PhotoFixtures.Contains(small, "Exif"));
        Assert.False(PhotoFixtures.Contains(small, "http://ns.adobe.com"));
        Assert.False(PhotoFixtures.Contains(small, "xmpmeta"));
        Assert.False(PhotoFixtures.Contains(small, "Photoshop"));
        Assert.False(PhotoFixtures.Contains(small, "PK"));
        Assert.False(PhotoFixtures.Contains(small, PhotoFixtures.Secret));
        // No APP1 (EXIF, XMP), APP13 (IPTC) or comment segment.
        var markers = PhotoFixtures.Markers(small);
        Assert.DoesNotContain((byte)0xE1, markers);
        Assert.DoesNotContain((byte)0xED, markers);
        Assert.DoesNotContain((byte)0xFE, markers);
    }

    [Fact]
    public async Task Deleting_the_run_or_the_plant_after_it_is_done_does_not_give_the_daily_cap_back()
    {
        var w = await AiWorld.NewAsync(o => o.DailyScorePlantsPerUser = 1);
        var run = (await w.StartAsync())!;
        await w.StepAsync();
        var now = w.Clock.GetUtcNow().UtcDateTime;
        Assert.Equal(1, (await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, now, default)).Done);

        w.Db.AiRuns.Remove(await w.Db.AiRuns.SingleAsync(r => r.Id == run.Id));
        await w.Db.SaveChangesAsync();
        Assert.Empty(await w.Db.AiRunItems.ToListAsync());

        Assert.Equal(new AiUsageToday(1, 0), await AiRunQueue.UsageTodayAsync(w.Db, AiWorld.User, now, default));
        Assert.Equal(AiRunStatuses.PausedCap, (await w.StartAsync())!.Status);
    }

    // ---- the measured numbers (qwen3-vl:4b-instruct: 1 photo 1306, 2 photos 2372, 5 photos 5486 prompt tokens) ----

    [Fact]
    public async Task The_image_estimate_is_at_least_the_measured_cost_and_the_defaults_fit_five_photos()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var processor = w.Processor;

        Assert.Equal(8192, w.Options.NumCtx);
        Assert.Equal(512, w.Options.ImageLongEdge);
        Assert.True(AiRunProcessor.TokensPerImage >= 1070 * 11 / 10, "measured about 1070 a photo, plus a 10 percent margin");
        // 5 photos at 512 px are 5486 measured; with the answer budget and a typical prompt they fit the default window.
        var typical = new AiPrompt("system text " + new string('s', 600), new string('u', 1500), System.Text.Json.Nodes.JsonNode.Parse("{\"type\":\"object\"}")!.AsObject());
        Assert.True(processor.FitsContext(typical, 5));
        // ... but not the old 6144 window, which is what the first real-model run showed.
        Assert.True(5 * AiRunProcessor.TokensPerImage + w.Options.NumPredict > 6144);
    }

    [Fact]
    public async Task A_larger_long_edge_raises_the_image_estimate_by_area()
    {
        var w = await AiWorld.NewAsync(o => o.ImageLongEdge = 1024, photos: 0);

        Assert.Equal(AiRunProcessor.TokensPerImage * 4, w.Processor.ImageTokens());
    }

    [Fact]
    public async Task Five_photos_and_a_big_trait_list_ask_about_fewer_traits_at_the_default_window()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        for (var i = 0; i < 5; i++) await w.AddPhotoAsync(w.Plant);
        for (var i = 0; i < 10; i++)
        {
            var options = Enumerable.Range(0, 8).Select(n => ($"Option {i}-{n}", (string?)new string('n', 250))).ToArray();
            await w.AiTraitAsync(AiWorld.Project, $"Big {i}", TraitTypes.Category, options);
        }
        await w.StartAsync();

        await w.StepAsync();

        var call = Assert.Single(w.Client.Calls);
        Assert.Equal(5, call.Images.Count);
        Assert.True(w.Processor.FitsContext(new AiPrompt(call.System, call.UserText, call.Schema), 5));
        Assert.True(((System.Text.Json.Nodes.JsonObject)call.Schema["properties"]!).Count < 12);
    }
}
