using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using static SeedsBank.Server.Tests.Ai.AiProposeKit;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, S4: a proposal run from the start to a draft that waits for approval. The processor's step method is
// called directly (no timer) with a scripted provider.
public class AiProposeRunTests
{
    private static async Task<PedigreeException> RefusedAsync(Task task) => await Assert.ThrowsAsync<PedigreeException>(() => task);

    // ---- start ----

    [Fact]
    public async Task Starting_queues_a_run_with_one_item_per_sampled_plant_and_calls_nobody()
    {
        var w = await WorldAsync(5);

        var run = await w.ProposeAsync(notify: true);

        Assert.Equal((AiRunKinds.Propose, AiRunStatuses.Queued, w.Pop(), 5, 0, 0), (run.Kind, run.Status, run.PopulationId, run.Total, run.Done, run.Failed));
        Assert.Null(run.Proposal);
        Assert.Null(run.PlantId);
        Assert.Empty(run.TraitIds);
        Assert.NotNull(run.EstimatedMinutes);
        var stored = await w.RunAsync(run.Id);
        Assert.True(stored.NotifyEmail);
        Assert.True(run.NotifyByEmail);
        Assert.True((await w.Runs.LatestPopulationRunAsync(AiWorld.Project, w.Pop(), default))!.NotifyByEmail);   // read back after a reload
        Assert.Equal(w.Options.Model, stored.Model);
        var items = await w.ItemsAsync(run.Id);
        Assert.Equal(5, items.Count);
        Assert.All(items, i => Assert.Equal((AiItemStatuses.Pending, (string?)null), (i.Status, i.Description)));
        Assert.Empty(w.Client.Calls);
        Assert.Empty(w.S.Storage.OpenedKeys);
    }

    [Fact]
    public async Task The_sample_is_at_most_ProposeSampleSize_spread_over_the_tags_and_the_same_every_time()
    {
        var w = await WorldAsync(30, o => o.ProposeSampleSize = 12);

        var first = await w.ProposeAsync();
        var firstPlants = (await w.ItemsAsync(first.Id)).Select(i => i.PlantId).ToList();
        await w.Runs.CancelAsync(AiWorld.Project, first.Id, default);
        var second = await w.ProposeAsync();
        var secondPlants = (await w.ItemsAsync(second.Id)).Select(i => i.PlantId).ToList();

        Assert.Equal(12, firstPlants.Count);
        Assert.Equal(12, first.Total);
        Assert.Equal(firstPlants, secondPlants);
        var tags = await w.Db.ProjectItems.Where(i => firstPlants.Contains(i.PlantId)).OrderBy(i => i.Tag).Select(i => i.Tag).ToListAsync();
        var all = (await w.Db.ProjectItems.Select(i => i.Tag).ToListAsync()).Order(StringComparer.Ordinal).ToList();
        Assert.Equal(all[0], tags[0]);                         // starts at the first tag
        Assert.True(all.IndexOf(tags[^1]) >= all.Count - all.Count / 12 - 1);   // and reaches the end, not just the first dozen
    }

    [Fact]
    public async Task Only_plants_with_a_photo_are_sampled()
    {
        var w = await WorldAsync(3);
        var bare = await w.S.FounderAsync(AiWorld.Project, "NO-PHOTO");

        var run = await w.ProposeAsync();

        Assert.Equal(3, run.Total);
        Assert.DoesNotContain(await w.ItemsAsync(run.Id), i => i.PlantId == bare.PlantId);
    }

    [Fact]
    public async Task Starting_is_refused_without_consent_without_ai_without_photos_or_for_another_projects_population_and_calls_nobody()
    {
        var w = await WorldAsync(3);
        var other = await w.OtherUserAsync();
        var otherPop = other.Plant.PopulationId;

        var noPopulation = await w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, 987654, false, default);
        var foreign = await w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, otherPop, false, default);
        Assert.Null(noPopulation);
        Assert.Null(foreign);

        await w.Consent.SetAsync(AiWorld.User, false, 0, default);
        var consent = await RefusedAsync(w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), false, default));
        Assert.Equal((PedigreeCodes.AiConsentRequired, 403), (consent.Code, consent.StatusCode));
        await w.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);

        var bare = await WorldAsync(2, photos: 0);
        var noPhotos = await RefusedAsync(bare.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, bare.Pop(), false, default));
        Assert.Equal((PedigreeCodes.NoPhotos, 409), (noPhotos.Code, noPhotos.StatusCode));
        Assert.Empty(await bare.Db.AiRuns.ToListAsync());

        w.Options.Enabled = false;
        var off = await RefusedAsync(w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), false, default));
        Assert.Equal((PedigreeCodes.AiUnavailable, 503), (off.Code, off.StatusCode));

        Assert.Empty(await w.Db.AiRuns.ToListAsync());
        Assert.Empty(w.Client.Calls);
        Assert.Empty(w.S.Storage.OpenedKeys);
    }

    [Fact]
    public async Task A_second_active_run_of_the_population_is_409_run_active_and_a_finished_one_is_not()
    {
        var w = await WorldAsync(3);
        var first = await w.ProposeAsync();

        var again = await RefusedAsync(w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), false, default));
        Assert.Equal((PedigreeCodes.RunActive, 409), (again.Code, again.StatusCode));

        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(first.Id)).Status);
        var next = await w.ProposeAsync();   // a draft waiting for approval does not block a new one
        Assert.NotEqual(first.Id, next.Id);
    }

    [Fact]
    public async Task Proposals_per_day_are_limited_and_the_429_says_when_to_come_back()
    {
        var w = await WorldAsync(3, o => o.DailyProposeRunsPerUser = 2);
        for (var i = 0; i < 2; i++)
        {
            var run = await w.ProposeAsync();
            await w.Runs.CancelAsync(AiWorld.Project, run.Id, default);
        }

        var ex = await RefusedAsync(w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), false, default));

        Assert.Equal((PedigreeCodes.DailyProposeLimit, 429), (ex.Code, ex.StatusCode));
        Assert.True(ex.RetryAfterSeconds > 0);
        Assert.Equal(2, await w.Db.AiRuns.CountAsync());
    }

    [Fact]
    public async Task A_full_queue_is_429_and_a_run_that_starts_after_the_daily_cap_waits_for_the_reset()
    {
        var full = await WorldAsync(5, o => o.MaxQueuedPlantsPerUser = 4);
        var ex = await RefusedAsync(full.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, full.Pop(), false, default));
        Assert.Equal((PedigreeCodes.QueueFull, 429), (ex.Code, ex.StatusCode));
        Assert.Empty(await full.Db.AiRuns.ToListAsync());

        var capped = await WorldAsync(3, o => o.DailyScorePlantsPerUser = 1);
        for (var i = 0; i < 1; i++) AiRunQueue.RecordCall(capped.Db, AiWorld.User, capped.Clock.GetUtcNow().UtcDateTime, AiUsageOutcomes.Ok);
        await capped.Db.SaveChangesAsync();
        var run = await capped.ProposeAsync();
        Assert.Equal(AiRunStatuses.PausedCap, run.Status);
        Assert.NotNull(run.PausedUntil);
    }

    // ---- the two stages ----

    [Fact]
    public async Task Every_sampled_plant_is_described_then_one_text_only_call_writes_the_proposal()
    {
        var w = await WorldAsync(5);
        var run = await w.ProposeAsync();

        for (var i = 0; i < 5; i++) Assert.True(await w.StepAsync());

        // All plants are in, the proposal is not: the descriptions wait on the items.
        var mid = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Running, 5, 0), (mid.Status, mid.DoneItems, mid.FailedItems));
        Assert.Null(mid.ProposalJson);
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.NotNull(i.Description));
        Assert.Null((await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!.Proposal);

        Assert.True(await w.StepAsync());
        Assert.False(await w.StepAsync());

        var done = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.AwaitingApproval, 5, (string?)null), (done.Status, done.DoneItems, done.ErrorCode));
        Assert.NotNull(done.FinishedAt);
        Assert.NotNull(done.ProposalJson);
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Null(i.Description));   // gone as soon as the proposal is written

        Assert.Equal(6, w.Client.Calls.Count);
        Assert.All(w.Client.Calls.Take(5), c => Assert.Single(c.Images));
        var synthesis = w.Client.Calls[5];
        Assert.Empty(synthesis.Images);
        Assert.Equal(TimeSpan.FromSeconds(w.Options.ProposeTimeoutSeconds), synthesis.Timeout);
        Assert.Equal(TimeSpan.FromSeconds(w.Options.PerPlantTimeoutSeconds), w.Client.Calls[0].Timeout);
    }

    [Fact]
    public async Task The_proposal_is_in_the_run_only_while_it_waits_and_example_plants_are_sampled_plants()
    {
        var w = await WorldAsync(5);

        var run = await w.ProposeAndFinishAsync();

        Assert.Equal(AiRunStatuses.AwaitingApproval, run.Status);
        Assert.Equal((5, 5, 0), (run.Total, run.Done, run.Failed));
        var traits = ProposalTraits(run).ToList();
        Assert.Equal(["Fruit colour", "Leaf damage"], traits.Select(t => t.GetProperty("name").GetString()));
        Assert.Equal(["t1", "t2"], traits.Select(t => t.GetProperty("key").GetString()));
        Assert.Equal([("fruit", false), ("leaf", true)], traits.Select(t => (t.GetProperty("kind").GetString()!, t.GetProperty("lessReliable").GetBoolean())));
        var sampled = (await w.ItemsAsync(run.Id)).Select(i => i.PlantId).ToHashSet();
        var examples = traits.SelectMany(t => t.GetProperty("options").EnumerateArray()).SelectMany(o => o.GetProperty("examplePlantIds").EnumerateArray().Select(e => e.GetString()!)).ToList();
        Assert.NotEmpty(examples);
        Assert.All(examples, e => Assert.Contains(e, sampled));
        Assert.Equal(5, run.Proposal!.Value.GetProperty("sampleSize").GetInt32());
        Assert.Equal(AiRunKinds.Propose, (await w.Runs.LatestPopulationRunAsync(AiWorld.Project, w.Pop(), default))!.Kind);
    }

    [Fact]
    public async Task An_example_that_is_not_in_the_sample_is_never_returned_even_if_the_stored_draft_has_one()
    {
        var w = await WorldAsync(3);
        var run = await w.ProposeAndFinishAsync();
        var stored = await w.Db.AiRuns.SingleAsync(r => r.Id == run.Id);
        var outsider = (await w.S.FounderAsync(AiWorld.Project, "OUTSIDER")).PlantId;
        var draft = ProposalJson.Read(stored.ProposalJson)!;
        var first = draft.Traits[0];
        var tampered = first with { Options = first.Options.Select(o => o with { ExamplePlantIds = o.ExamplePlantIds.Append(outsider).ToList() }).ToList() };
        stored.ProposalJson = ProposalJson.Serialize(draft with { Traits = [tampered, .. draft.Traits.Skip(1)] });
        await w.Db.SaveChangesAsync();
        Assert.Contains(outsider, stored.ProposalJson);

        var read = (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!;

        Assert.DoesNotContain(outsider, read.Proposal!.Value.GetRawText());
    }

    [Fact]
    public async Task Another_projects_traits_and_the_plants_tags_and_ids_never_reach_a_prompt_but_this_projects_AI_traits_do()
    {
        var w = await WorldAsync(4);
        var other = await w.OtherUserAsync();
        var foreign = await w.AiTraitAsync(other.Project, "ForeignTraitXylophone", TraitTypes.Category, [("ForeignOptionKazoo", "ForeignNoteBanjo"), ("B2", null)]);
        foreign.AiHowToJudge = "ForeignHowTuba";
        await w.Db.SaveChangesAsync();

        await w.ProposeAndFinishAsync();

        Assert.Equal(5, w.Client.Calls.Count);
        var everything = string.Join("\n", w.Client.Calls.Select(c => c.System + c.UserText + c.Schema.ToJsonString()));
        foreach (var secret in new[] { "ForeignTraitXylophone", "ForeignOptionKazoo", "ForeignNoteBanjo", "ForeignHowTuba", "Their colour", "TAG-SECRET-1", "F-001", w.Plant.PlantId, AiWorld.Project, other.Project })
        {
            Assert.DoesNotContain(secret, everything);
        }
        var synthesis = w.Client.Calls[^1];
        Assert.Contains("Colour", synthesis.UserText);          // this project's own AI traits are offered for reuse
        Assert.Contains($"\"key\":\"e{w.Colour.Id}\"", synthesis.UserText);
        Assert.All(w.Client.Calls.SkipLast(1), c => Assert.DoesNotContain("Colour", c.UserText));   // the describe stage has no breeder text
    }

    [Fact]
    public async Task What_the_model_said_about_a_plant_is_never_logged_never_returned_and_gone_after_the_proposal()
    {
        var logs = new CapturingLoggerProvider();
        using var factory = LoggerFactory.Create(b => b.SetMinimumLevel(LogLevel.Trace).AddProvider(logs));
        var w = await WorldAsync(3, logs: factory);
        w.Script(
            describe: n => DescribeJson("DescribePelican" + n),
            synth: _ => AiCallResult.Ok(SynthJson(Trait("TraitWalrus", options: [Opt("OptionOtter", "NoteGiraffe", "S1"), Opt("Other", "x", "S2")]))));

        var run = await w.ProposeAndFinishAsync();

        var text = string.Join("\n", logs.Lines);
        foreach (var secret in new[] { "DescribePelican", "TraitWalrus", "OptionOtter", "NoteGiraffe", "TAG-SECRET-1" }) Assert.DoesNotContain(secret, text);
        Assert.DoesNotContain("DescribePelican", JsonSerializer.Serialize(run));
        Assert.DoesNotContain("DescribePelican", JsonSerializer.Serialize(await w.ItemsAsync(run.Id)));
        Assert.Contains("TraitWalrus", run.Proposal!.Value.GetRawText());   // the draft itself is the owner's to read
        Assert.Contains(logs.Lines, l => l.Contains(run.Id.ToString()));
    }

    // ---- failures ----

    [Fact]
    public async Task A_plant_the_model_cannot_describe_is_retried_once_then_failed_and_the_others_still_make_a_proposal()
    {
        var w = await WorldAsync(4);
        var bad = await w.S.FounderAsync(AiWorld.Project, "A-BAD");   // sorts first, so it is the first call
        await w.AddPhotoAsync(bad);
        // Calls 1 (its first try) and 6 (its retry, after the four others) are garbage; 7 is the synthesis.
        w.Script(describe: n => n is 1 or 6 ? "garbage {" : DescribeJson());

        var run = await w.ProposeAsync();
        await w.DrainAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.AwaitingApproval, 4, 1), (stored.Status, stored.DoneItems, stored.FailedItems));
        var failed = Assert.Single(await w.ItemsAsync(run.Id), i => i.Status == AiItemStatuses.Failed);
        Assert.Equal((bad.PlantId, AiErrorCodes.InvalidOutput, (short)2, (string?)null), (failed.PlantId, failed.ErrorCode, failed.Attempts, failed.Description));
        Assert.Equal(7, w.Client.Calls.Count);
    }

    [Fact]
    public async Task Fewer_than_two_described_plants_fail_the_run_and_try_again_describes_only_the_failed_ones()
    {
        var w = await WorldAsync(3);
        w.Script(describe: _ => "garbage {");
        var run = await w.ProposeAsync();

        await w.DrainAsync();

        var failed = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Failed, AiErrorCodes.NotEnoughPlants, 3), (failed.Status, failed.ErrorCode, failed.FailedItems));
        Assert.Equal(6, w.Client.Calls.Count);   // no synthesis call

        w.Script(describe: _ => DescribeJson());
        var retried = (await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default))!;
        Assert.Equal(AiRunStatuses.Queued, retried.Status);
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
    }

    [Theory]
    [InlineData(AiFailure.Timeout, AiErrorCodes.Timeout)]
    [InlineData(AiFailure.Empty, AiErrorCodes.Empty)]
    [InlineData(AiFailure.Truncated, AiErrorCodes.Truncated)]
    [InlineData(AiFailure.BadResponse, AiErrorCodes.InvalidOutput)]
    public async Task A_synthesis_that_fails_twice_fails_the_run_with_a_stable_code_and_try_again_runs_only_the_synthesis(AiFailure failure, string code)
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Fail(failure));
        var run = await w.ProposeAsync();

        await w.DrainAsync();

        var failed = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Failed, code, (short)2), (failed.Status, failed.ErrorCode, failed.SynthesisAttempts));
        Assert.Equal(3 + 2, w.Client.Calls.Count);
        Assert.Null(failed.ProposalJson);
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.NotNull(i.Description));   // kept so a retry need not describe again

        w.Script();
        var retried = (await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default))!;
        Assert.Equal(AiRunStatuses.Queued, retried.Status);
        var before = w.Client.Calls.Count;
        await w.DrainAsync();
        Assert.Equal(before + 1, w.Client.Calls.Count);
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
    }

    [Fact]
    public async Task A_synthesis_with_no_usable_trait_is_an_invalid_output()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Ok(SynthJson(Trait("Bad", "number"), Trait("<b>x</b>"), Trait("Late blight"))));
        var run = await w.ProposeAsync();

        await w.DrainAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Failed, AiErrorCodes.InvalidOutput), (stored.Status, stored.ErrorCode));
        Assert.Null(stored.ProposalJson);
    }

    [Fact]
    public async Task A_provider_that_is_away_during_the_synthesis_keeps_the_run_waiting_and_the_descriptions_safe()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Fail(AiFailure.Unavailable));
        var run = await w.ProposeAsync();

        await w.DrainAsync();

        var waiting = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.WaitingForAi, waiting.Status);
        Assert.NotNull(waiting.PausedUntil);
        Assert.Equal((short)0, waiting.SynthesisAttempts);   // no attempt burned
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.NotNull(i.Description));

        w.Script();
        w.Clock.Advance(TimeSpan.FromMinutes(20));
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
    }

    // ---- the context window ----

    [Fact]
    public async Task Five_photos_of_one_plant_fit_the_context_with_the_default_settings_and_the_describe_answer_budget_is_small()
    {
        var w = await WorldAsync(2, photos: 5);
        w.Script();

        var run = await w.ProposeAsync();
        await w.DrainAsync();

        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
        var describe = w.Client.Calls[0];
        Assert.Equal(5, describe.Images.Count);
        Assert.Equal(AiRunProcessor.DescribeMaxTokens, describe.MaxTokens);
        Assert.Equal(w.Options.NumCtx, describe.NumCtx);
        var text = AiRunProcessor.TextTokens(new AiPrompt(describe.System, describe.UserText, describe.Schema));
        Assert.True(text + 5 * AiRunProcessor.TokensPerImage + describe.MaxTokens <= describe.NumCtx);
    }

    [Fact]
    public async Task The_synthesis_with_twelve_plants_and_twelve_existing_traits_leaves_room_for_a_full_answer()
    {
        var w = await WorldAsync(12);
        for (var i = 0; i < 11; i++)
        {
            await w.AiTraitAsync(AiWorld.Project, "Existing trait " + i, TraitTypes.Category,
                Enumerable.Range(1, 6).Select(n => ($"Option {n} of {i}", (string?)new string('x', 200))).ToArray());
        }

        await w.ProposeAndFinishAsync();

        var synthesis = w.Client.Calls[^1];
        Assert.Equal(13, w.Client.Calls.Count);
        var text = AiRunProcessor.TextTokens(new AiPrompt(synthesis.System, synthesis.UserText, synthesis.Schema));
        Assert.InRange(synthesis.MaxTokens, AiRunProcessor.MinSynthesisTokens, AiOptions.MaxNumPredict);
        Assert.True(text + synthesis.MaxTokens <= synthesis.NumCtx);
        Assert.Contains("Existing trait 0", synthesis.UserText);
    }

    [Fact]
    public async Task A_context_too_small_for_the_synthesis_fails_the_run_instead_of_truncating()
    {
        // Room for a one-photo describe call, not for the synthesis plus an answer of at least MinSynthesisTokens.
        var w = await WorldAsync(3, o => { o.NumCtx = 1800; o.NumPredict = 16; });
        var run = await w.ProposeAsync();

        await w.DrainAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Failed, AiErrorCodes.PromptTooLarge), (stored.Status, stored.ErrorCode));
        Assert.Equal(3, w.Client.Calls.Count);   // the three describes ran; the synthesis was never sent
    }

    [Fact]
    public async Task A_tight_context_drops_existing_traits_from_the_prompt_before_it_shrinks_the_answer()
    {
        var w = await WorldAsync(3, o => o.NumCtx = 3000);
        for (var i = 0; i < 11; i++)
        {
            var t = await w.AiTraitAsync(AiWorld.Project, "Existing trait " + i, TraitTypes.Category,
                Enumerable.Range(1, 6).Select(n => ($"Option {n} of {i} " + new string('o', 40), (string?)null)).ToArray());
            t.AiHowToJudge = new string('h', 300);
        }
        await w.Db.SaveChangesAsync();

        var run = await w.ProposeAndFinishAsync();

        Assert.Equal(AiRunStatuses.AwaitingApproval, run.Status);
        var synthesis = w.Client.Calls[^1];
        var offered = System.Text.RegularExpressions.Regex.Matches(synthesis.UserText, "\"key\":\"e\\d+\"").Count;
        Assert.InRange(offered, 1, 11);   // 13 AI traits exist and 12 is the cap: some were dropped for room
        Assert.True(synthesis.MaxTokens >= AiRunProcessor.MinSynthesisTokens);
        Assert.True(AiRunProcessor.TextTokens(new AiPrompt(synthesis.System, synthesis.UserText, synthesis.Schema)) + synthesis.MaxTokens <= 3000);
    }

    // ---- consent, cancel, switch off ----

    [Fact]
    public async Task Withdrawing_consent_while_a_plant_is_described_discards_the_description_and_cancels_the_run()
    {
        var w = await WorldAsync(3);
        w.Client.Handler = async (call, n) =>
        {
            await w.Consent.SetAsync(AiWorld.User, false, 0, default);
            return AiCallResult.Ok(DescribeJson());
        };
        var run = await w.ProposeAsync();

        await w.StepAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal((AiRunStatuses.Cancelled, AiErrorCodes.ConsentWithdrawn), (stored.Status, stored.ErrorCode));
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Null(i.Description));
        Assert.Single(w.Client.Calls);
    }

    [Fact]
    public async Task Withdrawing_consent_while_the_synthesis_runs_writes_no_proposal()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => throw new InvalidOperationException("replaced below"));
        w.Client.Handler = async (call, n) =>
        {
            if (IsDescribe(call)) return AiCallResult.Ok(DescribeJson());
            await w.Consent.SetAsync(AiWorld.User, false, 0, default);
            return AiCallResult.Ok(SynthJson(Trait("Fruit colour")));
        };
        var run = await w.ProposeAsync();

        await w.DrainAsync();

        var stored = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.Cancelled, stored.Status);
        Assert.Null(stored.ProposalJson);
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Null(i.Description));
    }

    [Fact]
    public async Task Cancelling_a_waiting_draft_throws_it_away_and_a_cancelled_run_never_gets_a_proposal()
    {
        var w = await WorldAsync(3);
        var run = await w.ProposeAndFinishAsync();
        Assert.NotNull(run.Proposal);

        Assert.True(await w.Runs.CancelAsync(AiWorld.Project, run.Id, default));

        var stored = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.Cancelled, stored.Status);
        Assert.Null(stored.ProposalJson);
        Assert.Null((await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!.Proposal);

        var second = await w.ProposeAsync();
        await w.StepAsync();
        await w.Runs.CancelAsync(AiWorld.Project, second.Id, default);
        await w.DrainAsync();
        var cancelled = await w.RunAsync(second.Id);
        Assert.Equal(AiRunStatuses.Cancelled, cancelled.Status);
        Assert.Null(cancelled.ProposalJson);
        Assert.All(await w.ItemsAsync(second.Id), i => Assert.Null(i.Description));
    }

    [Fact]
    public async Task A_stopped_describe_item_is_picked_up_after_the_lease_expires_and_still_ends_in_a_proposal()
    {
        var w = await WorldAsync(3);
        var run = await w.ProposeAsync();
        var item = (await w.Db.AiRunItems.Where(i => i.RunId == run.Id).OrderBy(i => i.Id).FirstAsync());
        item.Status = AiItemStatuses.Running;
        item.LeaseUntil = w.Clock.GetUtcNow().UtcDateTime.AddSeconds(-1);
        await w.Db.SaveChangesAsync();

        await w.DrainAsync();

        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
    }

    // ---- AI off ----

    [Fact]
    public async Task With_AI_off_the_app_graph_builds_nothing_runs_and_the_population_routes_answer_503_without_a_provider()
    {
        var config = new Microsoft.Extensions.Configuration.ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>()).Build();
        var services = new Microsoft.Extensions.DependencyInjection.ServiceCollection().AddLogging();
        var dbName = Guid.NewGuid().ToString();
        services.AddDbContext<SeedsBank.Server.Data.AppDbContext>(o => o.UseInMemoryDatabase(dbName));
        services.AddScoped<SeedsBank.Server.Services.ITraitService, SeedsBank.Server.Services.TraitService>();
        services.AddAi(config, isDevelopment: false);

        using var provider = services.BuildServiceProvider(new Microsoft.Extensions.DependencyInjection.ServiceProviderOptions { ValidateOnBuild = false, ValidateScopes = true });
        using var scope = provider.CreateScope();

        Assert.Empty(provider.GetServices<Microsoft.Extensions.Hosting.IHostedService>());
        Assert.IsType<DisabledAiVisionClient>(provider.GetRequiredService<IAiVisionClient>());
        var runs = scope.ServiceProvider.GetRequiredService<IAiRunService>();
        var ex = await RefusedAsync(runs.StartProposalAsync("u1", "p1", 1, false, default));
        Assert.Equal((PedigreeCodes.AiUnavailable, 503), (ex.Code, ex.StatusCode));
        Assert.Equal(503, (await RefusedAsync(runs.StartScoringAsync("u1", "p1", 1, new StartScoringRequest { TraitIds = [1] }, default))).StatusCode);
        Assert.Equal(503, (await RefusedAsync(runs.ApproveProposalAsync("u1", "p1", Guid.NewGuid(), new ApproveProposalRequest(), default))).StatusCode);
    }

    // ---- withdrawal, expiry, replacing drafts ----

    [Fact]
    public async Task Withdrawing_consent_cancels_a_waiting_draft_clears_it_and_it_can_no_longer_be_approved()
    {
        var w = await WorldAsync(3);
        var draft = await w.ProposeAndFinishAsync();
        Assert.NotNull(draft.Proposal);

        await w.Consent.SetAsync(AiWorld.User, false, 0, default);

        var stored = await w.RunAsync(draft.Id);
        Assert.Equal((AiRunStatuses.Cancelled, AiErrorCodes.ConsentWithdrawn), (stored.Status, stored.ErrorCode));
        Assert.Null(stored.ProposalJson);
        Assert.Null((await w.Runs.GetRunAsync(AiWorld.Project, draft.Id, default))!.Proposal);
        await w.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);
        var ex = await RefusedAsync(w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default));
        Assert.Equal(PedigreeCodes.NotAwaitingApproval, ex.Code);
        Assert.Empty(await w.Db.TraitDefinitions.Where(t => t.Name == "Fruit colour").ToListAsync());
    }

    [Fact]
    public async Task Withdrawing_consent_clears_the_descriptions_of_a_failed_proposal_run_and_leaves_other_users_alone()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Fail(AiFailure.Timeout));
        var failed = await w.ProposeAsync();
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.Failed, (await w.RunAsync(failed.Id)).Status);
        Assert.All(await w.ItemsAsync(failed.Id), i => Assert.NotNull(i.Description));
        var other = await w.OtherUserAsync();
        var second = await w.S.FounderAsync(other.Project, "B-2");
        await w.AddPhotoAsync(second, project: other.Project);
        w.Script();
        var theirs = (await w.Runs.StartProposalAsync(other.User, other.Project, other.Plant.PopulationId, false, default))!;
        await w.StepAsync();
        Assert.NotNull((await w.ItemsAsync(theirs.Id)).First().Description);

        await w.Consent.SetAsync(AiWorld.User, false, 0, default);

        Assert.All(await w.ItemsAsync(failed.Id), i => Assert.Null(i.Description));
        Assert.Equal(AiRunStatuses.Failed, (await w.RunAsync(failed.Id)).Status);
        Assert.Equal(AiRunStatuses.Running, (await w.RunAsync(theirs.Id)).Status);
        Assert.NotNull((await w.ItemsAsync(theirs.Id)).First().Description);
    }

    [Fact]
    public async Task The_descriptions_of_a_failed_proposal_run_are_deleted_by_the_worker_after_a_day_and_not_before()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Fail(AiFailure.Timeout));
        var run = await w.ProposeAsync();
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.Failed, (await w.RunAsync(run.Id)).Status);

        w.Clock.Advance(AiRunProcessor.FailedProposalKeep - TimeSpan.FromMinutes(1));
        await w.StepAsync();
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.NotNull(i.Description));

        w.Clock.Advance(TimeSpan.FromMinutes(2));
        await w.StepAsync();
        Assert.All(await w.ItemsAsync(run.Id), i => Assert.Null(i.Description));
        Assert.Equal(AiRunStatuses.Failed, (await w.RunAsync(run.Id)).Status);
        // With nothing left to describe again, try again has no plants to redo.
        w.Script();
        await Assert.ThrowsAsync<PedigreeException>(() => w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default));
    }

    [Fact]
    public async Task Starting_a_new_proposal_cancels_the_older_waiting_draft_of_the_population_only()
    {
        var w = await WorldAsync(3);
        var first = await w.ProposeAndFinishAsync();
        var other = await w.OtherUserAsync();
        var bSecond = await w.S.FounderAsync(other.Project, "B-2");
        await w.AddPhotoAsync(bSecond, project: other.Project);
        var theirs = (await w.Runs.StartProposalAsync(other.User, other.Project, other.Plant.PopulationId, false, default))!;
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(theirs.Id)).Status);

        var second = await w.ProposeAsync();

        var old = await w.RunAsync(first.Id);
        Assert.Equal((AiRunStatuses.Cancelled, (string?)null), (old.Status, old.ProposalJson));
        Assert.Equal(AiRunStatuses.Queued, (await w.RunAsync(second.Id)).Status);
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(theirs.Id)).Status);   // another project's draft is not touched
        var ex = await RefusedAsync(w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, first.Id, ApproveAll(first), default));
        Assert.Equal(PedigreeCodes.NotAwaitingApproval, ex.Code);
    }

    [Fact]
    public async Task A_refused_start_does_not_cancel_the_waiting_draft()
    {
        var w = await WorldAsync(3, o => o.DailyProposeRunsPerUser = 1);
        var first = await w.ProposeAndFinishAsync();

        await RefusedAsync(w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), false, default));

        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(first.Id)).Status);
    }
}
