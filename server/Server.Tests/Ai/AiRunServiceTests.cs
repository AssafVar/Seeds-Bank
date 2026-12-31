using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, S3: starting, reading, cancelling and retrying runs. A refusal makes no row and reads no photo.
public class AiRunServiceTests
{
    private static async Task<int> RowsAsync(AiWorld w) => await w.Db.AiRuns.CountAsync() + await w.Db.AiRunItems.CountAsync();

    private static async Task NothingHappenedAsync(AiWorld w)
    {
        Assert.Equal(0, await RowsAsync(w));
        Assert.Empty(w.Client.Calls);
        Assert.Empty(w.S.Storage.OpenedKeys);
    }

    // ---- start ----

    [Fact]
    public async Task Starting_queues_one_item_for_the_plant_with_the_ai_traits_and_the_model_name()
    {
        var w = await AiWorld.NewAsync();
        await w.AiTraitAsync(AiWorld.Project, "Not for AI", TraitTypes.Category, [("A", null), ("B", null)], ai: false);

        var run = (await w.StartAsync())!;

        Assert.Equal((AiRunKinds.Plant, AiRunStatuses.Queued, 1, 0, w.Plant.PlantId), (run.Kind, run.Status, run.Total, run.Done, run.PlantId));
        Assert.Equal(new[] { w.Colour.Id, w.Ripe.Id }.Order(), run.TraitIds.Order());
        Assert.Equal((0, 2), (run.QueuedAhead, run.EstimatedMinutes));
        Assert.Null(run.PausedUntil);
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiWorld.User, AiWorld.Project, "qwen3-vl:4b-instruct", (short)1), (stored.UserId, stored.ProjectId, stored.Model, stored.PromptVersion));
        Assert.Null(stored.PopulationId);
        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Pending, w.Plant.PlantId, AiWorld.Project), (item.Status, item.PlantId, item.ProjectId));
        Assert.Empty(w.Client.Calls);
    }

    [Fact]
    public async Task Starting_with_chosen_traits_uses_only_those()
    {
        var w = await AiWorld.NewAsync();

        var run = (await w.StartAsync(traitIds: [w.Ripe.Id, w.Ripe.Id]))!;

        Assert.Equal([w.Ripe.Id], run.TraitIds);
    }

    [Fact]
    public async Task With_AI_off_starting_answers_503_ai_unavailable_and_nothing_is_created()
    {
        var w = await AiWorld.NewAsync(o => o.Enabled = false);

        var ex = await TestServices.Rejects(() => w.StartAsync(), PedigreeCodes.AiUnavailable, 503);

        Assert.DoesNotContain(w.Plant.PlantId, ex.Message);
        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task Without_consent_starting_answers_403_ai_consent_required_and_nothing_is_created_or_read()
    {
        var w = await AiWorld.NewAsync(consent: false);

        await TestServices.Rejects(() => w.StartAsync(), PedigreeCodes.AiConsentRequired, 403);

        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task A_consent_for_an_older_notice_does_not_count()
    {
        var w = await AiWorld.NewAsync();
        var user = await w.Db.Users.SingleAsync();
        user.AiConsentNotice = "an-older-notice";
        await w.Db.SaveChangesAsync();

        await TestServices.Rejects(() => w.StartAsync(), PedigreeCodes.AiConsentRequired, 403);

        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task An_unknown_or_foreign_plant_gives_null_and_creates_nothing()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();

        Assert.Null(await w.Runs.StartPlantRunAsync(AiWorld.User, AiWorld.Project, "no-such-plant", null, default));
        Assert.Null(await w.Runs.StartPlantRunAsync(AiWorld.User, AiWorld.Project, other.Plant.PlantId, null, default));

        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task A_plant_with_no_photos_answers_409_no_photos()
    {
        var w = await AiWorld.NewAsync(photos: 0);

        await TestServices.Rejects(() => w.StartAsync(), PedigreeCodes.NoPhotos, 409);

        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task A_project_with_no_ai_trait_answers_400_no_ai_traits()
    {
        var w = await AiWorld.NewAsync();
        w.Colour.AiSuggest = false;
        w.Ripe.IsArchived = true;
        await w.Db.SaveChangesAsync();

        await TestServices.Rejects(() => w.StartAsync(), PedigreeCodes.NoAiTraits, 400);

        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task Chosen_traits_must_be_this_projects_ai_enabled_and_not_archived_with_one_answer_for_all()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var plain = await w.AiTraitAsync(AiWorld.Project, "Plain", TraitTypes.Category, [("A", null), ("B", null)], ai: false);
        var archived = await w.AiTraitAsync(AiWorld.Project, "Old", TraitTypes.Category, [("A", null), ("B", null)]);
        archived.IsArchived = true;
        await w.Db.SaveChangesAsync();

        var messages = new HashSet<string>();
        foreach (var id in new[] { plain.Id, archived.Id, other.Trait.Id, 99_999 })
        {
            var ex = await TestServices.Rejects(() => w.StartAsync(traitIds: [w.Colour.Id, id]), PedigreeCodes.TraitNotFound, 400);
            Assert.Equal("traitIds", ex.Field);
            messages.Add(ex.Message);
        }
        Assert.Single(messages);
        await TestServices.Rejects(() => w.StartAsync(traitIds: []), PedigreeCodes.InvalidInput, 400);
        await TestServices.Rejects(() => w.StartAsync(traitIds: Enumerable.Range(1, 13).ToList()), PedigreeCodes.InvalidInput, 400);
        await NothingHappenedAsync(w);
    }

    [Fact]
    public async Task A_plant_the_ai_is_already_working_on_answers_409_run_active_until_that_run_ends()
    {
        var w = await AiWorld.NewAsync();
        var first = (await w.StartAsync())!;

        await TestServices.Rejects(() => w.StartAsync(), PedigreeCodes.RunActive, 409);

        await w.StepAsync();
        var again = await w.StartAsync();
        Assert.NotEqual(first.Id, again!.Id);
    }

    [Fact]
    public async Task One_breeder_cannot_fill_the_queue_with_plant_runs_or_plants()
    {
        var w = await AiWorld.NewAsync(o => o.MaxQueuedPlantRunsPerUser = 2);
        for (var i = 0; i < 2; i++)
        {
            var p = await w.S.FounderAsync(AiWorld.Project);
            await w.AddPhotoAsync(p);
            await w.StartAsync(p);
        }
        var third = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(third);

        var ex = await TestServices.Rejects(() => w.StartAsync(third), PedigreeCodes.QueueFull, 429);
        Assert.NotNull(ex.RetryAfterSeconds);

        // Per-user plants waiting.
        var v = await AiWorld.NewAsync(o => o.MaxQueuedPlantsPerUser = 1);
        await v.StartAsync();
        var p2 = await v.S.FounderAsync(AiWorld.Project);
        await v.AddPhotoAsync(p2);
        await TestServices.Rejects(() => v.StartAsync(p2), PedigreeCodes.QueueFull, 429);
    }

    [Fact]
    public async Task The_site_wide_queue_limit_applies_to_every_user_but_other_users_runs_dont_count_against_the_per_user_one()
    {
        var w = await AiWorld.NewAsync(o => { o.MaxQueuedPlants = 2; o.MaxQueuedPlantsPerUser = 1; });
        var other = await w.OtherUserAsync();
        var third = await w.OtherUserAsync("u3", "p3");
        await w.StartAsync();
        await w.StartAsync(other.Plant, user: other.User, project: other.Project);

        await TestServices.Rejects(() => w.StartAsync(third.Plant, user: third.User, project: third.Project), PedigreeCodes.QueueFull, 429);
    }

    [Fact]
    public async Task A_run_started_when_the_days_budget_is_used_waits_for_the_reset_instead_of_looking_stuck()
    {
        var w = await AiWorld.NewAsync(o => o.DailyScorePlantsPerUser = 1);
        await w.StartAsync();
        await w.StepAsync();
        var p = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(p);

        var run = (await w.StartAsync(p))!;

        Assert.Equal(AiRunStatuses.PausedCap, run.Status);
        Assert.Equal(AiRunQueue.NextReset(w.Clock.GetUtcNow().UtcDateTime), run.PausedUntil);
        Assert.Null(run.EstimatedMinutes);
    }

    // ---- read ----

    [Fact]
    public async Task A_run_reads_back_only_inside_its_own_project()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var run = (await w.StartAsync())!;

        Assert.Equal(run.Id, (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!.Id);
        Assert.Null(await w.Runs.GetRunAsync(other.Project, run.Id, default));
        Assert.Null(await w.Runs.GetRunAsync(AiWorld.Project, Guid.NewGuid(), default));
    }

    [Fact]
    public async Task The_estimate_uses_the_recent_average_and_queued_ahead_is_a_bare_count()
    {
        var w = await AiWorld.NewAsync();
        var p2 = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(p2);
        var first = (await w.StartAsync())!;
        w.Clock.Advance(TimeSpan.FromSeconds(1));
        var second = (await w.StartAsync(p2))!;
        // Recent finished plants took 5 minutes each.
        var finished = new AiRun { Id = Guid.NewGuid(), ProjectId = AiWorld.Project, UserId = AiWorld.User, Kind = AiRunKinds.Plant, Status = AiRunStatuses.Done, QueuedAt = DateTime.UtcNow };
        w.Db.AiRuns.Add(finished);
        for (var i = 0; i < 3; i++)
        {
            var p = await w.S.FounderAsync(AiWorld.Project);
            w.Db.AiRunItems.Add(new AiRunItem { RunId = finished.Id, ProjectId = AiWorld.Project, PlantId = p.PlantId, Status = AiItemStatuses.Done, DurationMs = 300_000, FinishedAt = DateTime.UtcNow });
        }
        await w.Db.SaveChangesAsync();

        var read = (await w.Runs.GetRunAsync(AiWorld.Project, second.Id, default))!;

        Assert.Equal((1, 5), (read.QueuedAhead, read.EstimatedMinutes));
        Assert.Equal(0, (await w.Runs.GetRunAsync(AiWorld.Project, first.Id, default))!.QueuedAhead);
    }

    [Fact]
    public async Task The_latest_plant_run_is_the_newest_one_of_that_plant()
    {
        var w = await AiWorld.NewAsync();
        Assert.Null(await w.Runs.LatestPlantRunAsync(AiWorld.Project, w.Plant.PlantId, default));
        var first = (await w.StartAsync())!;
        await w.StepAsync();
        w.Clock.Advance(TimeSpan.FromSeconds(2));
        var second = (await w.StartAsync())!;

        var latest = await w.Runs.LatestPlantRunAsync(AiWorld.Project, w.Plant.PlantId, default);

        Assert.Equal(second.Id, latest!.Id);
        Assert.NotEqual(first.Id, latest.Id);
        Assert.True(await w.Runs.PlantExistsAsync(AiWorld.Project, w.Plant.PlantId, default));
        Assert.False(await w.Runs.PlantExistsAsync("p-other", w.Plant.PlantId, default));
    }

    // ---- cancel ----

    [Fact]
    public async Task Cancelling_a_queued_run_cancels_its_items_and_a_second_cancel_changes_nothing()
    {
        var w = await AiWorld.NewAsync();
        var run = (await w.StartAsync())!;

        Assert.True(await w.Runs.CancelAsync(AiWorld.Project, run.Id, default));

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Cancelled, true), (stored.Status, stored.CancelRequested));
        Assert.NotNull(stored.FinishedAt);
        Assert.Equal(AiItemStatuses.Cancelled, Assert.Single(await w.ItemsAsync(run.Id)).Status);
        Assert.True(await w.Runs.CancelAsync(AiWorld.Project, run.Id, default));
        Assert.Equal(AiRunStatuses.Cancelled, (await w.RunAsync(run.Id)).Status);
        Assert.False(await w.StepAsync());
        Assert.Empty(w.Client.Calls);
    }

    [Fact]
    public async Task Cancelling_an_unknown_foreign_or_finished_run()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var run = (await w.StartAsync())!;
        await w.StepAsync();

        Assert.False(await w.Runs.CancelAsync(AiWorld.Project, Guid.NewGuid(), default));
        Assert.False(await w.Runs.CancelAsync(other.Project, run.Id, default));
        // A run that had ended keeps its ending.
        Assert.True(await w.Runs.CancelAsync(AiWorld.Project, run.Id, default));
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);
    }

    // ---- retry ----

    private static async Task<AiRunDto> FailedRunAsync(AiWorld w, PlantDto? plant = null)
    {
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var run = (await w.StartAsync(plant))!;
        await w.StepAsync();
        await w.StepAsync();
        w.Client.Handler = null;
        return run;
    }

    [Fact]
    public async Task Retrying_puts_the_failed_plants_back_and_the_worker_finishes_them()
    {
        var w = await AiWorld.NewAsync();
        var run = await FailedRunAsync(w);
        Assert.Equal(AiRunStatuses.DoneWithErrors, (await w.RunAsync(run.Id)).Status);

        var again = (await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default))!;

        Assert.Equal((run.Id, AiRunStatuses.Queued, 0), (again.Id, again.Status, again.Failed));
        var item = Assert.Single(await w.ItemsAsync(run.Id));
        Assert.Equal((AiItemStatuses.Pending, (short)0, null), (item.Status, item.Attempts, item.ErrorCode));
        await w.StepAsync();
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Done, 1, 0), (stored.Status, stored.DoneItems, stored.FailedItems));
        Assert.Equal(2, (await w.ObservationsAsync()).Count);
    }

    [Fact]
    public async Task Retry_refuses_a_run_that_is_still_going_has_nothing_failed_or_is_not_yours_or_not_allowed()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        var going = (await w.StartAsync())!;
        await TestServices.Rejects(() => w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, going.Id, default), PedigreeCodes.RunActive, 409);

        await w.StepAsync();
        await TestServices.Rejects(() => w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, going.Id, default), PedigreeCodes.NothingToRetry, 409);

        Assert.Null(await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, Guid.NewGuid(), default));
        Assert.Null(await w.Runs.RetryFailedAsync(other.User, other.Project, going.Id, default));

        var p = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(p);
        var failed = await FailedRunAsync(w, p);
        await w.Consent.SetAsync(AiWorld.User, false, 0, default);
        await TestServices.Rejects(() => w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, failed.Id, default), PedigreeCodes.AiConsentRequired, 403);
        Assert.Equal(AiRunStatuses.DoneWithErrors, (await w.RunAsync(failed.Id)).Status);

        w.Options.Enabled = false;
        await TestServices.Rejects(() => w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, failed.Id, default), PedigreeCodes.AiUnavailable, 503);
    }

    // ---- status ----

    [Fact]
    public async Task The_status_counts_the_callers_own_finished_plants_today()
    {
        var w = await AiWorld.NewAsync();
        var other = await w.OtherUserAsync();
        await w.StartAsync();
        await w.StartAsync(other.Plant, user: other.User, project: other.Project);
        await w.StepAsync();
        await w.StepAsync();
        var status = new AiStatusService(Microsoft.Extensions.Options.Options.Create(w.Options), w.Client, w.Clock, w.Consent, w.Db);

        var mine = await status.GetStatusAsync(AiWorld.User, default);

        Assert.Equal(1, mine.UsedToday);
        Assert.Equal(50, mine.DailyLimit);
        Assert.Equal(1, (await status.GetStatusAsync(other.User, default)).UsedToday);
        Assert.Equal(0, (await status.GetStatusAsync("nobody", default)).UsedToday);
    }
}
