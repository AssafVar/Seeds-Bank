using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using static SeedsBank.Server.Tests.Ai.AiProposeKit;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, big populations: a score run covers every plant, only as many as the queue has room for are pending, the
// rest are held and join the queue as earlier plants finish. Every cap stays in force.
public class AiBigRunTests
{
    private static Task<AiRunDto> ScoreAsync(AiWorld w, int? population = null) =>
        w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, population ?? w.Pop(), new StartScoringRequest { TraitIds = [w.Colour.Id] }, default)!;

    private static async Task<(int Pending, int Running, int Held)> CountsAsync(AiWorld w, string user = AiWorld.User)
    {
        var items = await w.Db.AiRunItems.AsNoTracking()
            .Where(i => w.Db.AiRuns.Any(r => r.Id == i.RunId && r.UserId == user && AiRunStatuses.Active.Contains(r.Status))).ToListAsync();
        return (items.Count(i => i.Status == AiItemStatuses.Pending), items.Count(i => i.Status == AiItemStatuses.Running), items.Count(i => i.Status == AiItemStatuses.Held));
    }

    // A second population of the same project: children of a cross, each with a photo.
    private static async Task<int> SecondPopulationAsync(AiWorld w, int children)
    {
        var father = await w.S.FounderAsync(AiWorld.Project, "DAD-1");
        await w.AddPhotoAsync(father);
        var cross = await w.S.CrossAsync(AiWorld.Project, w.Plant, father, "Line B", count: children);
        foreach (var child in cross.Plants) await w.AddPhotoAsync(child);
        Assert.NotEqual(w.Pop(), cross.Plants[0].PopulationId);
        return cross.Plants[0].PopulationId;
    }

    [Fact]
    public async Task A_population_over_the_cap_is_accepted_with_exactly_the_free_room_queued_and_the_rest_held_in_tag_order()
    {
        var w = await WorldAsync(10, o => o.MaxQueuedPlantsPerUser = 4);

        var run = await ScoreAsync(w);

        Assert.Equal((10, 6, AiRunStatuses.Queued), (run.Total, run.Waiting, run.Status));
        var items = await w.ItemsAsync(run.Id);
        Assert.Equal(10, items.Count);
        Assert.Equal((4, 6), (items.Count(i => i.Status == AiItemStatuses.Pending), items.Count(i => i.Status == AiItemStatuses.Held)));
        var tags = await w.Db.ProjectItems.AsNoTracking().ToDictionaryAsync(i => i.PlantId, i => i.Tag);
        var byTag = items.Select(i => tags[i.PlantId]).ToList();
        Assert.Equal(byTag.OrderBy(t => t, StringComparer.Ordinal), byTag);                     // numbered in tag order
        Assert.All(items.Take(4), i => Assert.Equal(AiItemStatuses.Pending, i.Status));          // the first by tag go in
        Assert.Equal(10, (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!.Total);
    }

    [Fact]
    public async Task A_run_that_fits_has_nothing_held()
    {
        var w = await WorldAsync(4, o => o.MaxQueuedPlantsPerUser = 4);
        var run = await ScoreAsync(w);
        Assert.Equal(0, run.Waiting);
        Assert.Equal((4, 0, 0), await CountsAsync(w));
    }

    [Fact]
    public async Task A_population_of_151_plants_is_approved_at_the_real_cap_of_150()
    {
        var w = await WorldAsync(151);
        Assert.Equal(150, w.Options.MaxQueuedPlantsPerUser);
        var draft = await w.ProposeAndFinishAsync();

        var result = (await w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default))!;

        Assert.Equal((151, 1), (result.ScoreRun.Total, result.ScoreRun.Waiting));
        Assert.Equal((150, 0, 1), await CountsAsync(w));
    }

    [Fact]
    public async Task The_worker_releases_held_plants_as_others_finish_and_never_goes_over_the_cap()
    {
        var w = await WorldAsync(10, o => o.MaxQueuedPlantsPerUser = 4);
        var run = await ScoreAsync(w);
        var firstHeldIds = (await w.ItemsAsync(run.Id)).Where(i => i.Status == AiItemStatuses.Held).Select(i => i.Id).ToList();
        var released = new List<long>();

        var steps = 0;
        while (steps++ < 100 && await w.StepAsync())
        {
            var (pending, running, held) = await CountsAsync(w);
            Assert.True(pending + running <= 4, $"{pending} pending and {running} running");
            foreach (var id in firstHeldIds.Where(id => !released.Contains(id)))
            {
                var status = (await w.Db.AiRunItems.AsNoTracking().SingleAsync(i => i.Id == id)).Status;
                if (status != AiItemStatuses.Held) released.Add(id);
            }
            _ = held;
        }

        Assert.Equal(firstHeldIds, released);                                                    // released in order, every one
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Done, 10, 0), (stored.Status, stored.DoneItems, stored.FailedItems));
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Equal(AiItemStatuses.Done, i.Status));
        Assert.Equal(0, (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!.Waiting);
        Assert.Equal(10, (await w.ObservationsAsync()).Count);
    }

    [Fact]
    public async Task The_run_is_not_finished_while_plants_are_held_even_when_nothing_is_pending_for_a_moment()
    {
        var w = await WorldAsync(3, o => o.MaxQueuedPlantsPerUser = 1);
        var run = await ScoreAsync(w);

        Assert.True(await w.StepAsync());   // plant 1 done, plants 2 and 3 are held

        var stored = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.Running, stored.Status);
        Assert.Equal(1, stored.DoneItems);
        Assert.Equal((0, 0, 2), await CountsAsync(w));
        Assert.True(await w.StepAsync());   // the next step releases one and scores it
        Assert.Equal(2, (await w.RunAsync(run.Id)).DoneItems);
    }

    [Fact]
    public async Task The_site_wide_cap_limits_what_is_queued_too()
    {
        var w = await WorldAsync(6, o => { o.MaxQueuedPlantsPerUser = 10; o.MaxQueuedPlants = 3; });
        var run = await ScoreAsync(w);
        Assert.Equal((3, 3), (run.Total - run.Waiting, run.Waiting));

        for (var i = 0; i < 50 && await w.StepAsync(); i++)
        {
            Assert.True(await w.Db.AiRunItems.CountAsync(x => x.Status == AiItemStatuses.Pending || x.Status == AiItemStatuses.Running) <= 3);
        }
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);
    }

    [Fact]
    public async Task Another_users_queue_does_not_count_against_this_users_cap_but_their_plants_do_count_site_wide()
    {
        var w = await WorldAsync(6, o => { o.MaxQueuedPlantsPerUser = 4; o.MaxQueuedPlants = 5; });
        var other = await w.OtherUserAsync();
        await w.Runs.StartProposalAsync(other.User, other.Project, other.Plant.PopulationId, false, default);   // 1 plant of theirs

        var run = await ScoreAsync(w);

        Assert.Equal((6, 2), (run.Total, run.Waiting));   // site room is 5 - 1 = 4 and the user cap is 4
        Assert.Equal((4, 0, 2), await CountsAsync(w));
    }

    [Fact]
    public async Task The_daily_cap_still_pauses_a_run_that_has_held_plants_and_they_wait_for_the_reset()
    {
        var w = await WorldAsync(6, o => { o.MaxQueuedPlantsPerUser = 3; o.DailyScorePlantsPerUser = 2; });
        var run = await ScoreAsync(w);

        await w.DrainAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.PausedCap, 2), (stored.Status, stored.DoneItems));
        Assert.NotNull(stored.PausedUntil);
        var (pending, running, held) = await CountsAsync(w);
        Assert.True(pending + running <= 3);
        Assert.Equal(4, pending + running + held);
        var dto = (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!;
        Assert.Equal((6, held), (dto.Total, dto.Waiting));

        w.Clock.Advance(TimeSpan.FromDays(1));
        await w.DrainAsync();
        Assert.Equal(4, (await w.RunAsync(run.Id)).DoneItems);   // two more the next day, the others wait again
    }

    [Fact]
    public async Task A_run_started_when_the_day_is_used_up_pauses_at_once_with_everything_it_holds()
    {
        var w = await WorldAsync(6, o => { o.MaxQueuedPlantsPerUser = 2; o.DailyScorePlantsPerUser = 1; });
        AiRunQueue.RecordCall(w.Db, AiWorld.User, w.Clock.GetUtcNow().UtcDateTime, AiUsageOutcomes.Ok);
        await w.Db.SaveChangesAsync();

        var run = await ScoreAsync(w);

        Assert.Equal((AiRunStatuses.PausedCap, 4), (run.Status, run.Waiting));
    }

    [Fact]
    public async Task Cancelling_a_run_cancels_its_held_plants_too()
    {
        var w = await WorldAsync(8, o => o.MaxQueuedPlantsPerUser = 3);
        var run = await ScoreAsync(w);

        Assert.True(await w.Runs.CancelAsync(AiWorld.Project, run.Id, default));

        Assert.Equal(AiRunStatuses.Cancelled, (await w.RunAsync(run.Id)).Status);
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Equal(AiItemStatuses.Cancelled, i.Status));
        Assert.False(await w.StepAsync());
        Assert.Equal((0, 0, 0), await CountsAsync(w));
    }

    [Fact]
    public async Task A_cancel_while_a_plant_is_being_scored_ends_the_run_with_its_held_plants_cancelled()
    {
        var w = await WorldAsync(8, o => o.MaxQueuedPlantsPerUser = 3);
        var run = await ScoreAsync(w);
        w.Client.Handler = async (call, n) =>
        {
            await w.Runs.CancelAsync(AiWorld.Project, run.Id, default);   // while the model is thinking
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();
        w.Client.Handler = null;
        await w.DrainAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.Cancelled, stored.Status);
        Assert.DoesNotContain(await w.ItemsAsync(run.Id), i => i.Status is AiItemStatuses.Held or AiItemStatuses.Pending or AiItemStatuses.Running);
    }

    [Fact]
    public async Task Withdrawing_consent_cancels_held_plants_and_nothing_is_released_afterwards()
    {
        var w = await WorldAsync(8, o => o.MaxQueuedPlantsPerUser = 3);
        var run = await ScoreAsync(w);

        await w.Consent.SetAsync(AiWorld.User, false, 0, default);

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Cancelled, AiErrorCodes.ConsentWithdrawn), (stored.Status, stored.ErrorCode));
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Equal(AiItemStatuses.Cancelled, i.Status));
        Assert.False(await w.StepAsync());
        Assert.Equal(0, await w.Db.AiRunItems.CountAsync(i => i.Status == AiItemStatuses.Pending || i.Status == AiItemStatuses.Held));
    }

    [Fact]
    public async Task Try_again_after_a_failure_does_not_push_past_the_cap_and_the_held_plants_stay_held()
    {
        var w = await WorldAsync(8, o => { o.MaxQueuedPlantsPerUser = 3; o.MaxAttempts = 1; });
        var run = await ScoreAsync(w);
        w.Client.Handler = (call, n) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        for (var i = 0; i < 3; i++) await w.StepAsync();   // the three queued plants fail
        w.Client.Handler = null;
        await w.StepAsync();                                // the next batch is released and scored

        // The run is still going (5 more plants), so it cannot be retried yet.
        await Assert.ThrowsAsync<SeedsBank.Server.Services.Pedigree.PedigreeException>(() => w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default));

        await w.DrainAsync();
        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.DoneWithErrors, 3), (stored.Status, stored.FailedItems));

        var again = await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default);
        Assert.Equal(0, again!.Waiting);
        var (pending, running, held) = await CountsAsync(w);
        Assert.Equal((3, 0, 0), (pending, running, held));
    }

    [Fact]
    public async Task Two_populations_of_one_user_are_served_in_the_order_they_were_started_and_neither_starves()
    {
        var w = await WorldAsync(6, o => o.MaxQueuedPlantsPerUser = 4);
        var second = await SecondPopulationAsync(w, 5);   // the first population is now 6 plants and DAD-1: 7
        var a = await ScoreAsync(w);
        Assert.Equal((7, 3), (a.Total, a.Waiting));
        w.Clock.Advance(TimeSpan.FromSeconds(1));

        var b = await ScoreAsync(w, second);   // behind A's held plants: nothing of B is queued yet

        Assert.Equal((5, 5), (b.Total, b.Waiting));
        Assert.Equal((4, 0, 8), await CountsAsync(w));

        // Run the worker, checking after each step: never over the cap, and B gets nothing before A is fully released.
        var bGotIn = false;
        var aHeldWhenBGotIn = -1;
        for (var i = 0; i < 100 && await w.StepAsync(); i++)
        {
            var (pending, running, _) = await CountsAsync(w);
            Assert.True(pending + running <= 4);
            var bQueued = (await w.ItemsAsync(b.Id)).Count(x => x.Status != AiItemStatuses.Held);
            if (bQueued > 0 && !bGotIn)
            {
                bGotIn = true;
                aHeldWhenBGotIn = (await w.ItemsAsync(a.Id)).Count(x => x.Status == AiItemStatuses.Held);
            }
        }

        Assert.True(bGotIn);
        Assert.Equal(0, aHeldWhenBGotIn);
        Assert.Equal((AiRunStatuses.Done, AiRunStatuses.Done), ((await w.RunAsync(a.Id)).Status, (await w.RunAsync(b.Id)).Status));
    }

    [Fact]
    public async Task A_second_population_started_while_room_is_free_and_nothing_is_held_queues_normally()
    {
        var w = await WorldAsync(2, o => o.MaxQueuedPlantsPerUser = 4);
        var second = await SecondPopulationAsync(w, 3);
        var a = await ScoreAsync(w);
        Assert.Equal(0, a.Waiting);

        var b = await ScoreAsync(w, second);

        Assert.Equal((3, 2), (b.Total, b.Waiting));   // A (2 plants and DAD-1) uses 3 of the 4; B gets the 1 left, 2 held
    }

    [Fact]
    public async Task Held_plants_are_never_claimed_by_the_worker()
    {
        var w = await WorldAsync(5, o => o.MaxQueuedPlantsPerUser = 1);
        var run = await ScoreAsync(w);
        Assert.True(await w.StepAsync());
        Assert.Equal(1, w.Client.Calls.Count);   // one plant, one call: the held ones were not touched
        var items = await w.ItemsAsync(run.Id);
        Assert.Equal(1, items.Count(i => i.Status == AiItemStatuses.Done));
        Assert.Equal(4, items.Count(i => i.Status == AiItemStatuses.Held));
    }

    [Fact]
    public async Task A_step_releases_only_as_many_plants_as_the_queue_has_room_for()
    {
        var w = await WorldAsync(6, o => o.MaxQueuedPlantsPerUser = 2);
        var run = await ScoreAsync(w);
        Assert.Equal((2, 0, 4), await CountsAsync(w));
        w.Options.MaxQueuedPlantsPerUser = 5;   // the queue got room: the next step takes exactly that much

        await w.StepAsync();

        var (pending, running, held) = await CountsAsync(w);
        Assert.Equal((4, 0, 1), (pending, running, held));   // 2 + 3 released = 5 queued, one of them scored and done
        Assert.Equal(1, (await w.RunAsync(run.Id)).DoneItems);
    }

    [Fact]
    public async Task A_user_with_over_a_hundred_old_runs_cannot_crowd_another_user_out_of_the_release_window()
    {
        var w = await WorldAsync(2, o => o.MaxQueuedPlantsPerUser = 3);
        var other = await w.OtherUserAsync();
        var old = w.Clock.GetUtcNow().UtcDateTime.AddDays(-2);
        AiRun Run(string user, string project, DateTime at) => new()
        {
            Id = Guid.NewGuid(), ProjectId = project, UserId = user, Kind = AiRunKinds.Score, Status = AiRunStatuses.Queued,
            TraitIds = [], TotalItems = 1, QueuedAt = at, Model = "m", PromptVersion = 1,
        };
        for (var i = 0; i < 105; i++)
        {
            var run = Run(AiWorld.User, AiWorld.Project, old.AddSeconds(i));
            w.Db.AiRuns.Add(run);
            w.Db.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = AiWorld.Project, PlantId = $"old-{i}", Status = AiItemStatuses.Held });
        }
        var theirs = Run(other.User, other.Project, old.AddDays(1));
        w.Db.AiRuns.Add(theirs);
        w.Db.AiRunItems.Add(new AiRunItem { RunId = theirs.Id, ProjectId = other.Project, PlantId = other.Plant.PlantId, Status = AiItemStatuses.Held });
        await w.Db.SaveChangesAsync();

        await w.StepAsync();

        Assert.NotEqual(AiItemStatuses.Held, (await w.ItemsAsync(theirs.Id)).Single().Status);
        Assert.Equal(3, await w.Db.AiRunItems.CountAsync(i => i.ProjectId == AiWorld.Project && i.PlantId.StartsWith("old-") && i.Status != AiItemStatuses.Held));   // the cap, one of them already scored or failed
    }
}
