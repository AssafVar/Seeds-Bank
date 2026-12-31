using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Ai;
using static SeedsBank.Server.Tests.Ai.AiProposeKit;

namespace SeedsBank.Server.Tests.Postgres;

// Step 9, S4, on a real Postgres: the migration, the proposal run through the worker's real SQL paths, and the
// races on approving and starting (R-S4-1). Needs Postgres.
public class AiProposalPostgresTests
{
    private const string Before = "20261230184820_AddAiRuns";
    private const string Migration = "20261231191359_AddAiProposalColumns";

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    // ---- the migration ----

    [PostgresFact]
    public async Task Up_keeps_existing_runs_with_defaults_and_down_drops_only_the_new_columns()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);
        await db.Database.ExecuteSqlRawAsync("INSERT INTO users (\"userId\", email, password, \"isAdmin\", \"securityStamp\") VALUES ('u1','a@example.com','x',false,'s1')");
        await db.Database.ExecuteSqlRawAsync("INSERT INTO projects (project_id, user_id, project_name, plant_type, start_date, last_update) VALUES ('p1','u1','Tomatoes','Vegetable', now(), now())");
        var runId = Guid.NewGuid();
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO ai_runs (id, project_id, user_id, kind, status, trait_ids, total_items, done_items, failed_items, skipped_items, queued_at, cancel_requested, prompt_version, notify_email) " +
            $"VALUES ('{runId}','p1','u1','plant','done','[]',1,1,0,0, now(), false, 1, false)");

        await migrator.MigrateAsync(Migration);

        Assert.False(db.Database.HasPendingModelChanges());
        Assert.Equal(0, (await Query<short>(db, "SELECT synthesis_attempts AS \"Value\" FROM ai_runs")).Single());
        Assert.Equal(2000, (await Query<int>(db, "SELECT character_maximum_length AS \"Value\" FROM information_schema.columns WHERE table_name = 'ai_run_items' AND column_name = 'description'")).Single());
        Assert.Equal("YES", (await Query<string>(db, "SELECT is_nullable AS \"Value\" FROM information_schema.columns WHERE table_name = 'ai_run_items' AND column_name = 'description'")).Single());
        Assert.Equal(2L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE (table_name = 'ai_runs' AND column_name = 'synthesis_attempts') OR (table_name = 'ai_run_items' AND column_name = 'description')")).Single());

        await migrator.MigrateAsync(Before);

        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE (table_name = 'ai_runs' AND column_name = 'synthesis_attempts') OR (table_name = 'ai_run_items' AND column_name = 'description')")).Single());
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM ai_runs")).Single());
    }

    // ---- the whole thing through the real SQL paths ----

    [PostgresFact]
    public async Task A_proposal_runs_through_the_worker_gets_approved_and_scored_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(4, db: pg.NewContext());

        var draft = await w.ProposeAndFinishAsync();

        Assert.Equal(AiRunStatuses.AwaitingApproval, draft.Status);
        Assert.NotNull(draft.Proposal);
        Assert.Equal(0L, (await Query<long>(w.Db, "SELECT count(*) AS \"Value\" FROM ai_run_items WHERE description IS NOT NULL")).Single());

        var approved = (await w.Runs.ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default))!;
        Assert.Equal(2, approved.TraitIds.Count);
        await w.DrainAsync();
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(approved.ScoreRun.Id)).Status);
        Assert.Equal(4 * 2, await w.Db.PlantObservations.CountAsync(o => approved.TraitIds.Contains(o.TraitId)));
        Assert.Equal(AiRunStatuses.Approved, (await w.RunAsync(draft.Id)).Status);
    }

    // ---- approving ----

    [PostgresFact]
    public async Task Approving_the_same_draft_at_the_same_time_makes_the_traits_and_the_run_once_and_the_other_gets_409()
    {
        for (var round = 0; round < 4; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await WorldAsync(4, db: pg.NewContext());
            var draft = await w.ProposeAndFinishAsync();
            var request = ApproveAll(draft);
            var traits = await w.Db.TraitDefinitions.CountAsync();

            async Task<(ApproveProposalResponse? Ok, PedigreeException? Refused)> Approve()
            {
                await using var db = pg.NewContext();
                try { return (await w.RunsOn(db).ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, request, default), null); }
                catch (PedigreeException ex) { return (null, ex); }
            }

            var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(_ => Task.Run(Approve)));

            Assert.Single(results, r => r.Ok is not null);
            var refused = results.Where(r => r.Refused is not null).Select(r => r.Refused!).ToList();
            Assert.Equal(3, refused.Count);
            Assert.All(refused, ex => Assert.Equal((PedigreeCodes.NotAwaitingApproval, 409), (ex.Code, ex.StatusCode)));
            Assert.Equal(traits + 2, await w.Db.TraitDefinitions.CountAsync());
            Assert.Equal(1, await w.Db.AiRuns.CountAsync(r => r.Kind == AiRunKinds.Score));
            Assert.Equal(AiRunStatuses.Approved, (await w.RunAsync(draft.Id)).Status);
        }
    }

    [PostgresFact]
    public async Task A_name_taken_by_a_trait_that_commits_during_the_approval_rolls_everything_back()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(4, db: pg.NewContext());
        var draft = await w.ProposeAndFinishAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();

        // Someone else is adding "Leaf damage" in a transaction that has not committed yet: the approval does not
        // see it, creates "Fruit colour", then meets the name and has to give up.
        await using var other = pg.NewContext();
        await using var tx = await other.Database.BeginTransactionAsync();
        await other.Database.ExecuteSqlRawAsync($"INSERT INTO trait_definitions (project_id, name, type) VALUES ('{AiWorld.Project}', 'Leaf damage', 'number')");

        var approving = Task.Run(async () =>
        {
            await using var db = pg.NewContext();
            return await Assert.ThrowsAsync<PedigreeException>(() => w.RunsOn(db).ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default));
        });
        await Task.Delay(1500);
        await tx.CommitAsync();
        var ex = await approving;

        Assert.Equal((PedigreeCodes.NameTaken, 409), (ex.Code, ex.StatusCode));
        await using var check = pg.NewContext();
        Assert.Equal(traits + 1, await check.TraitDefinitions.CountAsync());                       // only the other breeder's trait
        Assert.Empty(await check.TraitDefinitions.Where(t => t.Name == "Fruit colour").ToListAsync());
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await check.AiRuns.AsNoTracking().SingleAsync(r => r.Id == draft.Id)).Status);
        Assert.Equal(0, await check.AiRuns.CountAsync(r => r.Kind == AiRunKinds.Score));
        Assert.NotNull((await check.AiRuns.AsNoTracking().SingleAsync(r => r.Id == draft.Id)).ProposalJson);
    }

    [PostgresFact]
    public async Task A_second_active_run_slipping_in_during_the_approval_is_409_run_active_and_nothing_stays_written()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(4, db: pg.NewContext());
        var draft = await w.ProposeAndFinishAsync();
        var traits = await w.Db.TraitDefinitions.CountAsync();

        // An uncommitted active run of the population (someone else's start): the unique index makes the approval wait,
        // then refuse.
        await using var other = pg.NewContext();
        await using var tx = await other.Database.BeginTransactionAsync();
        other.AiRuns.Add(new AiRun
        {
            Id = Guid.NewGuid(), ProjectId = AiWorld.Project, UserId = AiWorld.User, PopulationId = w.Pop(), Kind = AiRunKinds.Score,
            Status = AiRunStatuses.Queued, QueuedAt = DateTime.UtcNow, TraitIds = [w.Colour.Id],
        });
        await other.SaveChangesAsync();

        var approving = Task.Run(async () =>
        {
            await using var db = pg.NewContext();
            return await Assert.ThrowsAsync<PedigreeException>(() => w.RunsOn(db).ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, ApproveAll(draft), default));
        });
        await Task.Delay(1500);
        await tx.CommitAsync();
        var ex = await approving;

        Assert.Equal((PedigreeCodes.RunActive, 409), (ex.Code, ex.StatusCode));
        await using var check = pg.NewContext();
        Assert.Equal(traits, await check.TraitDefinitions.CountAsync());
        Assert.Equal(AiRunStatuses.AwaitingApproval, (await check.AiRuns.AsNoTracking().SingleAsync(r => r.Id == draft.Id)).Status);
    }

    [PostgresFact]
    public async Task Two_proposals_started_at_the_same_time_make_one_run_and_one_409()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(4, db: pg.NewContext());

        async Task<string> Start()
        {
            await using var db = pg.NewContext();
            try { await w.RunsOn(db).StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), false, default); return "ok"; }
            catch (PedigreeException ex) { return ex.Code; }
        }
        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => Task.Run(Start)));

        Assert.Equal(1, results.Count(r => r == "ok"));
        Assert.Equal(4, results.Count(r => r == PedigreeCodes.RunActive));
        Assert.Equal(1, await w.Db.AiRuns.CountAsync(r => r.Kind == AiRunKinds.Propose));
        Assert.Equal(4, await w.Db.AiRunItems.CountAsync());
    }

    [PostgresFact]
    public async Task Deleting_a_population_takes_its_runs_items_and_descriptions_with_it()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(3, db: pg.NewContext());
        var run = await w.ProposeAsync();
        await w.StepAsync();
        Assert.Equal(1L, (await Query<long>(w.Db, "SELECT count(*) AS \"Value\" FROM ai_run_items WHERE description IS NOT NULL")).Single());

        await w.Db.Database.ExecuteSqlRawAsync($"DELETE FROM projects WHERE project_id = '{AiWorld.Project}'");

        Assert.Equal(0L, (await Query<long>(w.Db, "SELECT count(*) AS \"Value\" FROM ai_run_items")).Single());
        Assert.Equal(0L, (await Query<long>(w.Db, "SELECT count(*) AS \"Value\" FROM ai_runs")).Single());
        Assert.NotEqual(Guid.Empty, run.Id);
    }

    [PostgresFact]
    public async Task A_cancel_racing_an_approval_never_leaves_a_cancelled_run_with_a_score_run_or_overwrites_approved()
    {
        for (var round = 0; round < 6; round++)
        {
            using var pg = TestDbContextFactory.CreatePostgres();
            var w = await WorldAsync(3, db: pg.NewContext());
            var draft = await w.ProposeAndFinishAsync();
            var request = ApproveAll(draft);

            async Task Approve()
            {
                await using var db = pg.NewContext();
                try { await w.RunsOn(db).ApproveProposalAsync(AiWorld.User, AiWorld.Project, draft.Id, request, default); }
                catch (PedigreeException) { }
            }
            async Task Cancel()
            {
                await using var db = pg.NewContext();
                await w.RunsOn(db).CancelAsync(AiWorld.Project, draft.Id, default);
            }
            await Task.WhenAll(Task.Run(Approve), Task.Run(Cancel));

            await using var check = pg.NewContext();
            var status = (await check.AiRuns.AsNoTracking().SingleAsync(r => r.Id == draft.Id)).Status;
            var scores = await check.AiRuns.CountAsync(r => r.Kind == AiRunKinds.Score);
            Assert.True((status, scores) is (AiRunStatuses.Approved, 1) or (AiRunStatuses.Cancelled, 0), $"{status} with {scores} score runs");
        }
    }
}
