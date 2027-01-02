using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Selection;
using static SeedsBank.Server.Tests.Ai.AiProposeKit;

namespace SeedsBank.Server.Tests.Ai;

// Step 9, S4: approving a proposal (traits and the score run in one unit), scoring again, and what happens to the
// values afterwards. Runs on the in-memory database; the transaction and the race are in AiProposalPostgresTests.
public class AiApproveTests
{
    private static async Task<PedigreeException> RefusedAsync(Task task) => await Assert.ThrowsAsync<PedigreeException>(() => task);

    private static async Task<(AiWorld W, AiRunDto Run)> ReadyAsync(int plants = 5, Action<AiOptions>? tweak = null)
    {
        var w = await WorldAsync(plants, tweak);
        return (w, await w.ProposeAndFinishAsync());
    }

    private static Task<ApproveProposalResponse?> ApproveAsync(AiWorld w, AiRunDto run, ApproveProposalRequest request) =>
        w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, run.Id, request, default);

    // Nothing was written: the draft still waits, no trait and no run was added.
    private static async Task AssertUntouchedAsync(AiWorld w, AiRunDto run, int traits, int runs)
    {
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
        Assert.NotNull((await w.RunAsync(run.Id)).ProposalJson);
        Assert.Equal(traits, await w.Db.TraitDefinitions.CountAsync());
        Assert.Equal(runs, await w.Db.AiRuns.CountAsync());
    }

    // ---- the happy path ----

    [Fact]
    public async Task Approving_makes_normal_traits_with_AI_on_notes_and_hints_and_a_server_set_less_reliable_flag()
    {
        var (w, run) = await ReadyAsync();

        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;

        Assert.Equal(2, result.TraitIds.Count);
        var traits = await w.Db.TraitDefinitions.Include(t => t.Options).Where(t => result.TraitIds.Contains(t.Id)).OrderBy(t => t.Id).ToListAsync();
        var (colour, damage) = (traits[0], traits[1]);
        Assert.Equal(("Fruit colour", TraitTypes.Category, true, false, "Look at the ripe fruit."), (colour.Name, colour.Type, colour.AiSuggest, colour.AiLessReliable, colour.AiHowToJudge));
        Assert.Equal(["Red", "Green", "Yellow"], colour.Options.OrderBy(o => o.Position).Select(o => o.Label));
        Assert.Equal(["Fully red.", "Green when ripe.", "Yellow when ripe."], colour.Options.OrderBy(o => o.Position).Select(o => o.AiNote));
        Assert.Equal(("Leaf damage", TraitTypes.Scale, true, true), (damage.Name, damage.Type, damage.AiSuggest, damage.AiLessReliable));   // a leaf trait is less reliable
        Assert.Equal(["None", "Some", "A lot"], damage.Options.OrderBy(o => o.Position).Select(o => o.Label));
        // Like a trait made by hand: no target set, not archived, nothing observed.
        Assert.All(traits, t => Assert.Equal((0, false, (string?)null), (t.Weight, t.IsArchived, t.Direction)));
        Assert.Empty(await w.Db.PlantObservations.Where(o => result.TraitIds.Contains(o.TraitId)).ToListAsync());
    }

    [Fact]
    public async Task Approving_marks_the_draft_approved_and_queues_a_score_run_over_the_whole_population_in_the_same_unit()
    {
        var (w, run) = await ReadyAsync(4);
        var bare = await w.S.FounderAsync(AiWorld.Project, "NO-PHOTO");   // a plant with no photo is listed as skipped

        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;

        var stored = await w.RunAsync(run.Id);
        Assert.Equal(AiRunStatuses.Approved, stored.Status);
        Assert.Null(stored.ProposalJson);
        var score = result.ScoreRun;
        Assert.Equal((AiRunKinds.Score, AiRunStatuses.Queued, w.Pop(), 5, 0, 1), (score.Kind, score.Status, score.PopulationId, score.Total, score.Done, score.Skipped));
        Assert.Equal(result.TraitIds, score.TraitIds);
        var items = await w.ItemsAsync(score.Id);
        Assert.Equal(4, items.Count(i => i.Status == AiItemStatuses.Pending));
        Assert.Equal(AiItemStatuses.NoPhotos, items.Single(i => i.PlantId == bare.PlantId).Status);
        Assert.Null((await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!.Proposal);   // not returned once approved
        Assert.Equal(AiRunKinds.Score, (await w.Runs.LatestPopulationRunAsync(AiWorld.Project, w.Pop(), default))!.Kind);
    }

    [Fact]
    public async Task The_score_run_asks_about_the_approved_traits_and_writes_unconfirmed_suggestions()
    {
        var (w, run) = await ReadyAsync(3);
        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;
        w.Client.Calls.Clear();

        await w.DrainAsync();

        Assert.Equal(3, w.Client.Calls.Count);
        Assert.All(w.Client.Calls, c =>
        {
            Assert.Contains("Fruit colour", c.UserText);
            Assert.Contains("Fully red.", c.UserText);          // the option notes reach the scoring prompt
        });
        var rows = await w.ObservationsAsync();
        Assert.Equal(3 * 2, rows.Count);
        Assert.All(rows, o => Assert.Equal((ObservationSources.AiSuggested, false, result.ScoreRun.Id), (o.Source, o.Confirmed, o.AiRunId)));
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(result.ScoreRun.Id)).Status);
    }

    [Fact]
    public async Task Ranking_can_use_an_approved_trait_once_the_breeder_has_confirmed_values()
    {
        var (w, run) = await ReadyAsync(3);
        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;
        await w.DrainAsync();
        var colourId = result.TraitIds[0];
        var colour = await w.Db.TraitDefinitions.Include(t => t.Options).SingleAsync(t => t.Id == colourId);
        var red = colour.Options.Single(o => o.Label == "Red");
        await w.S.Traits.SetTargetAsync(AiWorld.Project, colourId, new TraitTargetRequest { Weight = 3, DesiredOptionId = red.Id });
        var q = new RankingQuery(1, 50, null, null, null);

        var before = (await w.S.Selection.GetRankingAsync(AiWorld.Project, w.Pop(), q))!;

        // Unconfirmed suggestions are not values: nothing scores yet.
        Assert.Equal("no_values", before.Traits.Single(t => t.TraitId == colourId).State);
        Assert.All(before.Items.Items, i => Assert.True(i.Incomplete));

        var suggestions = await w.Db.PlantObservations.Where(o => o.TraitId == colourId).OrderBy(o => o.Id).ToListAsync();
        await w.S.Observations.ConfirmAsync(AiWorld.Project, suggestions[0].PlantId, suggestions[0].Id, null);   // accepted as suggested: Red
        var green = colour.Options.Single(o => o.Label == "Green");
        await w.S.Observations.ConfirmAsync(AiWorld.Project, suggestions[1].PlantId, suggestions[1].Id, new ConfirmObservationRequest { OptionId = green.Id });   // changed to Green

        var after = (await w.S.Selection.GetRankingAsync(AiWorld.Project, w.Pop(), q))!;
        Assert.Equal("scored", after.Traits.Single(t => t.TraitId == colourId).State);
        Assert.Equal(2, after.Items.Items.Count(i => !i.Incomplete));
        Assert.Equal(suggestions[0].PlantId, after.Items.Items.OrderBy(i => i.Rank ?? int.MaxValue).First().PlantId);   // Red is wanted
        Assert.True(after.Items.Items.Single(i => i.PlantId == suggestions[2].PlantId).Incomplete);                      // still only a suggestion
    }

    // ---- the body is never trusted ----

    [Fact]
    public async Task The_edits_the_breeder_made_are_what_is_created()
    {
        var (w, run) = await ReadyAsync();
        var request = ApproveAll(run);
        request.Traits = [request.Traits![0]];                          // the second trait was removed
        request.Traits[0]!.Name = "  Skin colour ";
        request.Traits[0]!.Options!.Add(new ApproveOptionRequest { Label = "Purple", Note = "dark" });
        request.Traits[0]!.HowToJudge = "Check the skin.";

        var result = (await ApproveAsync(w, run, request))!;

        var trait = await w.Db.TraitDefinitions.Include(t => t.Options).SingleAsync(t => t.Id == result.TraitIds.Single());
        Assert.Equal(("Skin colour", "Check the skin."), (trait.Name, trait.AiHowToJudge));
        Assert.Equal(["Red", "Green", "Yellow", "Purple"], trait.Options.OrderBy(o => o.Position).Select(o => o.Label));
        Assert.Equal("dark", trait.Options.Single(o => o.Label == "Purple").AiNote);
    }

    [Fact]
    public async Task Less_reliable_follows_the_kind_the_server_stored_for_the_key_and_the_body_has_no_field_for_it()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Ok(SynthJson(
            Trait("Fruit colour", basedOn: "fruit_colour"), Trait("Leaf shape", basedOn: "leaf_form"), Trait("Habit", basedOn: "plant_habit"), Trait("Other thing", basedOn: "other"))));
        var run = await w.ProposeAndFinishAsync();
        Assert.Empty(typeof(ApproveTraitRequest).GetProperties().Where(p => p.Name.Contains("Reliable", StringComparison.OrdinalIgnoreCase) || p.Name.Contains("Kind", StringComparison.OrdinalIgnoreCase)));

        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;

        var traits = await w.Db.TraitDefinitions.Where(t => result.TraitIds.Contains(t.Id)).OrderBy(t => t.Id).ToListAsync();
        Assert.Equal([("Fruit colour", false), ("Leaf shape", true), ("Habit", true), ("Other thing", true)], traits.Select(t => (t.Name, t.AiLessReliable)));
    }

    [Fact]
    public async Task A_type_edited_to_number_is_400_ai_trait_type_and_a_changed_scale_or_category_type_is_400()
    {
        var (w, run) = await ReadyAsync();
        var before = (await w.Db.TraitDefinitions.CountAsync(), await w.Db.AiRuns.CountAsync());

        var number = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t1") { t.Type = "number"; t.Options = []; } })));
        var text = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t1") t.Type = "text"; })));
        var swapped = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t1") t.Type = "scale"; })));
        var junk = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t1") t.Type = "bogus"; })));

        Assert.Equal((PedigreeCodes.AiTraitType, 400, "traits[0].aiSuggest"), (number.Code, number.StatusCode, number.Field));
        Assert.Equal(PedigreeCodes.AiTraitType, text.Code);
        Assert.Equal(("traits[0].type", 400), (swapped.Field, swapped.StatusCode));
        Assert.Equal(400, junk.StatusCode);
        await AssertUntouchedAsync(w, run, before.Item1, before.Item2);
    }

    [Fact]
    public async Task A_trait_that_is_not_in_the_proposal_or_listed_twice_or_too_many_is_400_and_writes_nothing()
    {
        var (w, run) = await ReadyAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();

        var invented = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t2") t.Key = "t99"; })));
        var twice = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => t.Key = "t1")));
        var none = await RefusedAsync(ApproveAsync(w, run, new ApproveProposalRequest { Traits = [] }));
        var nulls = await RefusedAsync(ApproveAsync(w, run, new ApproveProposalRequest { Traits = [null] }));
        var many = await RefusedAsync(ApproveAsync(w, run, new ApproveProposalRequest { Traits = Enumerable.Range(0, 9).Select(_ => (ApproveTraitRequest?)ApproveAll(run).Traits![0]).ToList() }));

        Assert.All(new[] { invented, twice, none, nulls, many }, e => Assert.Equal((400, PedigreeCodes.InvalidInput), (e.StatusCode, e.Code)));
        Assert.Equal("traits[1].key", invented.Field);
        await AssertUntouchedAsync(w, run, traits, 1);
    }

    [Theory]
    [InlineData("name", "")]
    [InlineData("name", "   ")]
    [InlineData("name", "bad\u0007name")]
    [InlineData("name", "zero\u200Bwidth")]
    [InlineData("howToJudge", "bad\u0000hint")]
    [InlineData("howToJudge", "TOO_LONG")]
    [InlineData("optionNote", "TOO_LONG")]
    [InlineData("optionNote", "bad\u0007note")]
    [InlineData("optionLabel", "")]
    [InlineData("optionLabel", "Red")]            // the same as another option
    [InlineData("tooManyOptions", "")]
    [InlineData("nameTwice", "")]
    public async Task Every_string_and_count_is_checked_again_with_the_rules_of_a_trait_made_by_hand(string what, string value)
    {
        var (w, run) = await ReadyAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();
        var long300 = new string('x', 301);
        var request = ApproveAll(run, t =>
        {
            if (t.Key != "t1") return;
            switch (what)
            {
                case "name": t.Name = value; break;
                case "howToJudge": t.HowToJudge = value == "TOO_LONG" ? long300 : value; break;
                case "optionNote": t.Options![0]!.Note = value == "TOO_LONG" ? long300 : value; break;
                case "optionLabel": t.Options![1]!.Label = value == "" ? " " : value; break;
                case "tooManyOptions": t.Options = Enumerable.Range(1, 31).Select(i => (ApproveOptionRequest?)new ApproveOptionRequest { Label = "O" + i }).ToList(); break;
                case "nameTwice": break;
            }
        });
        if (what == "nameTwice") request.Traits![1]!.Name = request.Traits[0]!.Name.ToUpperInvariant();

        var ex = await RefusedAsync(ApproveAsync(w, run, request));

        Assert.Equal(400, ex.StatusCode);
        Assert.StartsWith("traits[", ex.Field);
        await AssertUntouchedAsync(w, run, traits, 1);
    }

    [Fact]
    public async Task A_body_of_another_run_or_project_or_kind_is_404_and_a_double_approval_is_409_not_awaiting_approval()
    {
        var (w, run) = await ReadyAsync();
        var other = await w.OtherUserAsync();
        var request = ApproveAll(run);

        Assert.Null(await w.Runs.ApproveProposalAsync(other.User, other.Project, run.Id, request, default));          // another project
        Assert.Null(await w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, Guid.NewGuid(), request, default)); // no such run
        var plantRun = (await w.StartAsync())!;
        Assert.Null(await w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, plantRun.Id, request, default));    // not a proposal run
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);

        Assert.NotNull(await ApproveAsync(w, run, request));
        var traits = await w.Db.TraitDefinitions.CountAsync();
        var runs = await w.Db.AiRuns.CountAsync();

        var again = await RefusedAsync(ApproveAsync(w, run, request));

        Assert.Equal((PedigreeCodes.NotAwaitingApproval, 409), (again.Code, again.StatusCode));
        Assert.Equal((traits, runs), (await w.Db.TraitDefinitions.CountAsync(), await w.Db.AiRuns.CountAsync()));
    }

    [Fact]
    public async Task A_draft_that_is_still_running_cancelled_or_failed_cannot_be_approved()
    {
        var w = await WorldAsync(3);
        var running = await w.ProposeAsync();
        var request = new ApproveProposalRequest { Traits = [new ApproveTraitRequest { Key = "t1", Name = "X", Type = "category", Options = [new() { Label = "A" }, new() { Label = "B" }] }] };

        var early = await RefusedAsync(ApproveAsync(w, running, request));
        Assert.Equal(PedigreeCodes.NotAwaitingApproval, early.Code);

        await w.DrainAsync();
        var ready = (await w.Runs.GetRunAsync(AiWorld.Project, running.Id, default))!;
        await w.Runs.CancelAsync(AiWorld.Project, running.Id, default);
        var cancelled = await RefusedAsync(ApproveAsync(w, ready, ApproveAll(ready)));
        Assert.Equal((PedigreeCodes.NotAwaitingApproval, 409), (cancelled.Code, cancelled.StatusCode));
        Assert.DoesNotContain(await w.Db.TraitDefinitions.ToListAsync(), t => t.Name == "Fruit colour");
    }

    [Fact]
    public async Task Approving_needs_consent_and_AI_on_and_calls_no_provider()
    {
        var (w, run) = await ReadyAsync(3);
        var calls = w.Client.Calls.Count;

        await w.Consent.SetAsync(AiWorld.User, false, 0, default);
        var noConsent = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run)));
        await w.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);
        run = await w.ProposeAndFinishAsync();   // withdrawing cancelled the first draft: this is a fresh one
        calls = w.Client.Calls.Count;
        w.Options.Enabled = false;
        var off = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run)));

        Assert.Equal((PedigreeCodes.AiConsentRequired, 403), (noConsent.Code, noConsent.StatusCode));
        Assert.Equal((PedigreeCodes.AiUnavailable, 503), (off.Code, off.StatusCode));
        Assert.Equal(calls, w.Client.Calls.Count);
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await w.RunAsync(run.Id)).Status);
    }

    // ---- atomic ----

    [Fact]
    public async Task A_name_that_is_taken_creates_no_trait_and_no_run_and_the_draft_can_still_be_approved_after_a_rename()
    {
        var (w, run) = await ReadyAsync();
        await w.S.AddTraitAsync(AiWorld.Project, "LEAF DAMAGE", TraitTypes.Scale, "a", "b");   // clashes with the SECOND trait, case-insensitively
        var traits = await w.Db.TraitDefinitions.CountAsync();

        var ex = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run)));

        Assert.Equal((PedigreeCodes.NameTaken, 409, "traits[1].name"), (ex.Code, ex.StatusCode, ex.Field));
        Assert.Contains("Leaf damage", ex.Message);
        await AssertUntouchedAsync(w, run, traits, 1);       // the first trait was not created either
        Assert.Empty(await w.Db.AiRunItems.Where(i => i.Status == AiItemStatuses.Pending && i.RunId != run.Id).ToListAsync());

        var result = await ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t2") t.Name = "Leaf marks"; }));

        Assert.NotNull(result);
        Assert.Equal(traits + 2, await w.Db.TraitDefinitions.CountAsync());
    }

    [Fact]
    public async Task A_population_bigger_than_the_queue_is_approved_with_the_rest_held_and_a_busy_population_still_refuses_with_nothing_written()
    {
        // (Was: a full queue refused the approval with 429. Step 9 big populations: it now queues what fits, holds the rest.)
        var (w, run) = await ReadyAsync(5, o => o.MaxQueuedPlantsPerUser = 5);
        w.Options.MaxQueuedPlantsPerUser = 4;
        var traits = await w.Db.TraitDefinitions.CountAsync();

        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;

        Assert.Equal((5, 1), (result.ScoreRun.Total, result.ScoreRun.Waiting));
        var items = await w.ItemsAsync(result.ScoreRun.Id);
        Assert.Equal((4, 1), (items.Count(i => i.Status == AiItemStatuses.Pending), items.Count(i => i.Status == AiItemStatuses.Held)));
        Assert.Equal(AiRunStatuses.Approved, (await w.RunAsync(run.Id)).Status);
        Assert.Equal(traits + 2, await w.Db.TraitDefinitions.CountAsync());
    }

    [Fact]
    public async Task A_population_that_is_busy_refuses_the_approval_with_nothing_written()
    {
        var (w, run) = await ReadyAsync(5);
        var traits = await w.Db.TraitDefinitions.CountAsync();

        var scoring = await w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, w.Pop(), new StartScoringRequest { TraitIds = [w.Colour.Id] }, default);
        Assert.NotNull(scoring);
        var busy = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run)));
        Assert.Equal((PedigreeCodes.RunActive, 409), (busy.Code, busy.StatusCode));
        await AssertUntouchedAsync(w, run, traits, 2);
    }

    // ---- reuse of a trait the project already has ----

    private static async Task<(AiWorld W, AiRunDto Run)> ReadyWithExistingAsync(string existingNote = "")
    {
        var w = await WorldAsync(4);
        var existing = await w.S.AddTraitAsync(AiWorld.Project, "Colour of the fruit", TraitTypes.Category, "Red", "Green", "Yellow");
        existing.Options.First().AiNote = existingNote.Length == 0 ? null : existingNote;
        await w.Db.SaveChangesAsync();
        return (w, await w.ProposeAndFinishAsync());
    }

    [Fact]
    public async Task Reusing_an_existing_trait_turns_AI_on_fills_only_empty_hints_and_creates_nothing_for_it()
    {
        var (w, run) = await ReadyWithExistingAsync("my own red note");
        var existing = await w.Db.TraitDefinitions.Include(t => t.Options).SingleAsync(t => t.Name == "Colour of the fruit");
        existing.AiHowToJudge = "my own hint";
        existing.AiLessReliable = true;                      // a flag the breeder set stays
        await w.Db.SaveChangesAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();

        var result = (await ApproveAsync(w, run, ApproveAll(run, t =>
        {
            if (t.Key != "t1") return;
            t.ExistingTraitId = existing.Id;
            t.Options![0]!.Note = "a new red note";
            t.Options[1]!.Note = "a new green note";
            t.HowToJudge = "a new hint";
        })))!;

        Assert.Equal(traits + 1, await w.Db.TraitDefinitions.CountAsync());   // only the second trait is new
        Assert.Contains(existing.Id, result.TraitIds);
        Assert.Equal(existing.Id, result.TraitIds[0]);
        var reloaded = await w.Db.TraitDefinitions.AsNoTracking().Include(t => t.Options).SingleAsync(t => t.Id == existing.Id);
        Assert.Equal((true, true, "my own hint", "Colour of the fruit"), (reloaded.AiSuggest, reloaded.AiLessReliable, reloaded.AiHowToJudge, reloaded.Name));
        Assert.Equal("my own red note", reloaded.Options.Single(o => o.Label == "Red").AiNote);       // not overwritten
        Assert.Equal("a new green note", reloaded.Options.Single(o => o.Label == "Green").AiNote);    // an empty one is filled
        Assert.Equal(result.TraitIds, result.ScoreRun.TraitIds);
    }

    [Fact]
    public async Task Reuse_is_refused_for_a_missing_foreign_archived_other_type_other_options_or_twice_and_nothing_is_written()
    {
        var (w, run) = await ReadyWithExistingAsync();
        var existing = await w.Db.TraitDefinitions.SingleAsync(t => t.Name == "Colour of the fruit");
        var other = await w.OtherUserAsync();
        var foreign = await w.Db.TraitDefinitions.SingleAsync(t => t.ProjectId == other.Project);
        var scale = await w.S.AddTraitAsync(AiWorld.Project, "A scale", TraitTypes.Scale, "Red", "Green", "Yellow");
        var fewer = await w.S.AddTraitAsync(AiWorld.Project, "Fewer", TraitTypes.Category, "Red");
        var archived = await w.S.AddTraitAsync(AiWorld.Project, "Old", TraitTypes.Category, "Red", "Green", "Yellow");
        archived.IsArchived = true;
        await w.Db.SaveChangesAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();
        var foreignBefore = System.Text.Json.JsonSerializer.Serialize(await w.Db.TraitDefinitions.AsNoTracking().Where(t => t.ProjectId == other.Project).ToListAsync());

        async Task<PedigreeException> Reuse(int id) => await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => { if (t.Key == "t1") t.ExistingTraitId = id; })));

        var missing = await Reuse(987654);
        var foreignEx = await Reuse(foreign.Id);
        var archivedEx = await Reuse(archived.Id);
        var otherType = await Reuse(scale.Id);
        var otherOptions = await Reuse(fewer.Id);
        var twice = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => t.ExistingTraitId = existing.Id)));

        Assert.Equal((404, PedigreeCodes.TraitNotFound), (missing.StatusCode, missing.Code));
        Assert.Equal((404, PedigreeCodes.TraitNotFound, missing.Message), (foreignEx.StatusCode, foreignEx.Code, foreignEx.Message));   // a foreign id looks exactly like a missing one
        Assert.Equal((409, PedigreeCodes.TraitArchived), (archivedEx.StatusCode, archivedEx.Code));
        Assert.Equal((400, PedigreeCodes.InvalidInput), (otherType.StatusCode, otherType.Code));
        Assert.Equal((400, PedigreeCodes.InvalidOption), (otherOptions.StatusCode, otherOptions.Code));
        Assert.Equal((400, PedigreeCodes.InvalidInput), (twice.StatusCode, twice.Code));
        await AssertUntouchedAsync(w, run, traits, 1);
        Assert.Equal(foreignBefore, System.Text.Json.JsonSerializer.Serialize(await w.Db.TraitDefinitions.AsNoTracking().Where(t => t.ProjectId == other.Project).ToListAsync()));
        Assert.False((await w.Db.TraitDefinitions.AsNoTracking().SingleAsync(t => t.Id == existing.Id)).AiSuggest);
    }

    [Fact]
    public async Task The_proposal_offers_this_projects_AI_trait_for_reuse_and_the_approval_lands_on_it()
    {
        var w = await WorldAsync(4);
        w.Script(synth: _ => AiCallResult.Ok(SynthJson(Trait("Another name for colour", reuse: $"e{w.Colour.Id}", options: [Opt("Red", "x", "S1"), Opt("Purple", "y", "S2")]))));

        var run = await w.ProposeAndFinishAsync();

        var t = Assert.Single(ProposalTraits(run));
        Assert.Equal(w.Colour.Id, t.GetProperty("existingTraitId").GetInt32());
        Assert.Equal("Colour", t.GetProperty("name").GetString());           // the existing trait's own name and options win
        Assert.Equal(["Red", "Purple"], w.Colour.Options.OrderBy(o => o.Position).Select(o => o.Label));
        Assert.Equal(["Red", "Purple"], t.GetProperty("options").EnumerateArray().Select(o => o.GetProperty("label").GetString()));
        var traits = await w.Db.TraitDefinitions.CountAsync();

        var result = (await ApproveAsync(w, run, ApproveAll(run)))!;

        Assert.Equal([w.Colour.Id], result.TraitIds);
        Assert.Equal(traits, await w.Db.TraitDefinitions.CountAsync());
    }

    // ---- scoring again ----

    [Fact]
    public async Task Scoring_a_population_again_queues_a_score_run_for_AI_traits_of_the_project_only()
    {
        var w = await WorldAsync(3);
        var bare = await w.S.FounderAsync(AiWorld.Project, "NO-PHOTO");

        var run = (await w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, w.Pop(), new StartScoringRequest { TraitIds = [w.Colour.Id, w.Ripe.Id], NotifyByEmail = true }, default))!;

        Assert.Equal((AiRunKinds.Score, AiRunStatuses.Queued, w.Pop(), 4, 1), (run.Kind, run.Status, run.PopulationId, run.Total, run.Skipped));
        Assert.Equal([w.Colour.Id, w.Ripe.Id], run.TraitIds);
        Assert.True((await w.RunAsync(run.Id)).NotifyEmail);
        Assert.True(run.NotifyByEmail);
        Assert.Equal(AiItemStatuses.NoPhotos, (await w.ItemsAsync(run.Id)).Single(i => i.PlantId == bare.PlantId).Status);
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(run.Id)).Status);
        Assert.Equal(3 * 2, (await w.ObservationsAsync()).Count);
    }

    [Fact]
    public async Task Scoring_refuses_a_trait_that_is_not_an_AI_trait_of_this_project_without_consent_without_photos_or_when_busy()
    {
        var w = await WorldAsync(3);
        var other = await w.OtherUserAsync();
        var foreign = await w.Db.TraitDefinitions.SingleAsync(t => t.ProjectId == other.Project);
        var plain = await w.S.AddTraitAsync(AiWorld.Project, "Plain", TraitTypes.Category, "A", "B");
        Task<AiRunDto?> Start(params int[] ids) => w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, w.Pop(), new StartScoringRequest { TraitIds = ids.ToList() }, default);

        foreach (var ids in new[] { new[] { foreign.Id }, [plain.Id], [w.Colour.Id, 987654], [], Enumerable.Range(1, 13).ToArray() })
        {
            var ex = await RefusedAsync(Start(ids));
            Assert.Equal(400, ex.StatusCode);
        }
        Assert.Empty(await w.Db.AiRuns.ToListAsync());

        var first = await Start(w.Colour.Id);
        var busy = await RefusedAsync(Start(w.Colour.Id));
        Assert.Equal((PedigreeCodes.RunActive, 409), (busy.Code, busy.StatusCode));

        await w.Runs.CancelAsync(AiWorld.Project, first!.Id, default);
        await w.Consent.SetAsync(AiWorld.User, false, 0, default);
        Assert.Equal(PedigreeCodes.AiConsentRequired, (await RefusedAsync(Start(w.Colour.Id))).Code);
        await w.Consent.SetAsync(AiWorld.User, true, AiHost.LocalConsentVersion, default);

        var bare = await WorldAsync(2, photos: 0);
        var noPhotos = await RefusedAsync(bare.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, bare.Pop(), new StartScoringRequest { TraitIds = [bare.Colour.Id] }, default));
        Assert.Equal((PedigreeCodes.NoPhotos, 409), (noPhotos.Code, noPhotos.StatusCode));

        Assert.Null(await w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, 987654, new StartScoringRequest { TraitIds = [w.Colour.Id] }, default));
        Assert.Null(await w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, other.Plant.PopulationId, new StartScoringRequest { TraitIds = [w.Colour.Id] }, default));
        Assert.Empty(w.Client.Calls);
    }

    [Fact]
    public async Task Scoring_again_never_overwrites_a_confirmed_value()
    {
        var (w, run) = await ReadyAsync(3);
        var first = (await ApproveAsync(w, run, ApproveAll(run)))!;
        await w.DrainAsync();
        var colourId = first.TraitIds[0];
        var suggestion = await w.Db.PlantObservations.Where(o => o.TraitId == colourId).OrderBy(o => o.Id).FirstAsync();
        await w.S.Observations.ConfirmAsync(AiWorld.Project, suggestion.PlantId, suggestion.Id, null);
        w.Client.Calls.Clear();

        var again = (await w.Runs.StartScoringAsync(AiWorld.User, AiWorld.Project, w.Pop(), new StartScoringRequest { TraitIds = [colourId] }, default))!;
        await w.DrainAsync();

        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(again.Id)).Status);
        var kept = await w.Db.PlantObservations.AsNoTracking().SingleAsync(o => o.Id == suggestion.Id);
        Assert.True(kept.Confirmed);
        Assert.Equal(1, await w.Db.PlantObservations.CountAsync(o => o.PlantId == suggestion.PlantId && o.TraitId == colourId));
        Assert.Equal(2, w.Client.Calls.Count);   // the confirmed plant is skipped without a model call
    }

    // ---- injection: AI-written text stays text ----

    [Fact]
    public async Task Markup_and_web_addresses_in_a_proposal_never_become_a_trait_and_hostile_text_the_breeder_keeps_is_stored_as_plain_text()
    {
        var w = await WorldAsync(3);
        w.Script(synth: _ => AiCallResult.Ok(SynthJson(
            Trait("<img src=x onerror=alert(1)>"),
            Trait("Visit http://evil.example", options: [Opt("A"), Opt("B")]),
            Trait("Fine name", options: [Opt("Click [here](javascript:1)", "x"), Opt("B")]),
            Trait("Safe trait", options: [Opt("Round", "a note", "S1"), Opt("Flat", "other note", "S2")]))));

        var run = await w.ProposeAndFinishAsync();

        Assert.Equal(["Safe trait"], ProposalTraits(run).Select(t => t.GetProperty("name").GetString()));
        Assert.DoesNotContain("<", run.Proposal!.Value.GetRawText().Replace("\\u003C", "<"));
        Assert.DoesNotContain("evil", run.Proposal!.Value.GetRawText());

        // Quotes and ampersands the breeder writes are stored as they are (React renders text only); markup is refused.
        var markup = await RefusedAsync(ApproveAsync(w, run, ApproveAll(run, t => t.Name = "<b>mine</b>")));
        Assert.Equal(400, markup.StatusCode);
        var result = (await ApproveAsync(w, run, ApproveAll(run, t => t.Name = "mine & 'quoted'")))!;
        Assert.Equal("mine & 'quoted'", (await w.Db.TraitDefinitions.SingleAsync(t => t.Id == result.TraitIds.Single())).Name);
    }

    [Theory]
    [InlineData("name", "see http://evil.example")]
    [InlineData("name", "<b>x</b>")]
    [InlineData("howToJudge", "mail mailto:a@b.example")]
    [InlineData("optionLabel", "data:text/html,x")]
    [InlineData("optionNote", "click [here](javascript:1)")]
    [InlineData("optionNote", "ｈｔｔｐ://x")]
    public async Task Markup_or_a_web_address_in_the_approve_body_is_400_with_the_field_and_writes_nothing(string what, string value)
    {
        var (w, run) = await ReadyAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();
        var request = ApproveAll(run, t =>
        {
            if (t.Key != "t1") return;
            switch (what)
            {
                case "name": t.Name = value; break;
                case "howToJudge": t.HowToJudge = value; break;
                case "optionLabel": t.Options![0]!.Label = value; break;
                default: t.Options![1]!.Note = value; break;
            }
        });

        var ex = await RefusedAsync(ApproveAsync(w, run, request));

        Assert.Equal((400, PedigreeCodes.InvalidInput), (ex.StatusCode, ex.Code));
        Assert.StartsWith("traits[0].", ex.Field);
        Assert.Contains(what == "optionLabel" ? "label" : what == "optionNote" ? "note" : what, ex.Field!, StringComparison.OrdinalIgnoreCase);
        await AssertUntouchedAsync(w, run, traits, 1);
    }
}
