using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Ai;

namespace SeedsBank.Server.Tests.Postgres;

// Step 9, S3, on a real Postgres: the M2 migration, the indexes and checks, the advisory lock, the claim and the
// locks around the write. Needs Postgres.
public class AiRunsPostgresTests
{
    private const string Before = "20261226140351_AddAiConsentAndTraitAiFields";
    private const string Migration = "20261230184820_AddAiRuns";

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    private static Task<int> Exec(AppDbContext db, string sql) => db.Database.ExecuteSqlRawAsync(sql);

    // ---- the migration ----

    [PostgresFact]
    public async Task Up_keeps_every_existing_row_with_empty_ai_columns_and_down_restores_the_old_schema()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);

        await Exec(db, "INSERT INTO users (\"userId\", email, password, \"isAdmin\", \"securityStamp\") VALUES ('u1','a@example.com','x',false,'s1')");
        await Exec(db, "INSERT INTO projects (project_id, user_id, project_name, plant_type, start_date, last_update) VALUES ('p1','u1','Tomatoes','Vegetable', now(), now())");
        await Exec(db, "INSERT INTO trait_definitions (project_id, name, type) VALUES ('p1','Weight','number')");
        var constraintsBefore = await Query<string>(db, ConstraintsSql);

        await migrator.MigrateAsync(Migration);

        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM ai_runs")).Single());
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM ai_run_items")).Single());
        Assert.Equal(4L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'plant_observations' AND column_name IN ('ai_confidence','ai_reason','ai_run_id','confirmed_at')")).Single());
        Assert.False(db.Database.HasPendingModelChanges());

        await migrator.MigrateAsync(Before);

        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name IN ('ai_runs','ai_run_items')")).Single());
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'plant_observations' AND column_name IN ('ai_confidence','ai_reason','ai_run_id','confirmed_at')")).Single());
        Assert.Equal(constraintsBefore, await Query<string>(db, ConstraintsSql));
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM trait_definitions")).Single());
    }

    private const string ConstraintsSql =
        "SELECT conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid) AS \"Value\" FROM pg_constraint " +
        "WHERE conrelid::regclass::text IN ('plant_observations','users','trait_definitions') ORDER BY 1";

    // ---- indexes, checks and keys ----

    private static async Task<AiWorld> WorldAsync(PostgresTestDb pg, Action<AiOptions>? tweak = null, int photos = 1) =>
        await AiWorld.NewAsync(tweak, photos: photos, db: pg.NewContext());

    private static AiRun Run(string kind, string status, int? populationId = null, string user = AiWorld.User, string? plantId = null) => new()
    {
        PlantId = plantId,
        Id = Guid.NewGuid(), ProjectId = AiWorld.Project, UserId = user, PopulationId = populationId, Kind = kind, Status = status,
        QueuedAt = DateTime.UtcNow, TraitIds = [1],
    };

    [PostgresFact]
    public async Task Only_one_active_population_run_per_population_but_plant_runs_are_exempt()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var pop = w.Plant.PopulationId;
        w.Db.AiRuns.Add(Run(AiRunKinds.Score, AiRunStatuses.Queued, pop));
        await w.Db.SaveChangesAsync();

        // A second active one for the same population: refused, whatever its kind.
        foreach (var (kind, status) in new[] { (AiRunKinds.Score, AiRunStatuses.Running), (AiRunKinds.Propose, AiRunStatuses.PausedCap), (AiRunKinds.Score, AiRunStatuses.WaitingForAi) })
        {
            await using var other = pg.NewContext();
            other.AiRuns.Add(Run(kind, status, pop));
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => other.SaveChangesAsync());
            Assert.Contains("IX_ai_runs_one_active_population_run", ((PostgresException)ex.InnerException!).ConstraintName);
        }

        // Ended runs, other populations and plant runs do not count.
        await using var ok = pg.NewContext();
        ok.AiRuns.Add(Run(AiRunKinds.Score, AiRunStatuses.Done, pop));
        ok.AiRuns.Add(Run(AiRunKinds.Propose, AiRunStatuses.AwaitingApproval, pop));
        ok.AiRuns.Add(Run(AiRunKinds.Plant, AiRunStatuses.Queued, plantId: "plant-a"));
        ok.AiRuns.Add(Run(AiRunKinds.Plant, AiRunStatuses.Queued, plantId: "plant-b"));
        ok.AiRuns.Add(Run(AiRunKinds.Plant, AiRunStatuses.Done, plantId: "plant-a"));
        await ok.SaveChangesAsync();

        // ... but a second active run of the same plant is refused by the database itself.
        await using var dup = pg.NewContext();
        dup.AiRuns.Add(Run(AiRunKinds.Plant, AiRunStatuses.PausedCap, plantId: "plant-a"));
        var dupEx = await Assert.ThrowsAsync<DbUpdateException>(() => dup.SaveChangesAsync());
        Assert.Equal("IX_ai_runs_one_active_plant_run", ((PostgresException)dupEx.InnerException!).ConstraintName);
    }

    [PostgresFact]
    public async Task The_checks_hold_in_the_database_itself()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var run = Run(AiRunKinds.Plant, AiRunStatuses.Queued);
        w.Db.AiRuns.Add(run);
        await w.Db.SaveChangesAsync();

        async Task Refused(string sql) => await Assert.ThrowsAsync<PostgresException>(() => Exec(w.Db, sql));
        await Refused("UPDATE ai_runs SET status = 'bogus'");
        await Refused("UPDATE ai_runs SET kind = 'bogus'");
        await Refused("UPDATE ai_runs SET done_items = -1");
        await Refused("INSERT INTO ai_run_items (run_id, project_id, plant_id, status) SELECT id, project_id, '" + w.Plant.PlantId + "', 'bogus' FROM ai_runs");

        var obs = (colName: "ai_confidence", value: "'certain'");
        string Insert(string source, bool confirmed, string? confidence, string? reason = null) =>
            "INSERT INTO plant_observations (project_id, plant_id, trait_id, option_id, observed_on, source, confirmed, ai_confidence, ai_reason) " +
            $"SELECT '{AiWorld.Project}', '{w.Plant.PlantId}', t.id, o.id, '2026-07-01', '{source}', {(confirmed ? "true" : "false")}, " +
            $"{(confidence is null ? "NULL" : "'" + confidence + "'")}, {(reason is null ? "NULL" : "'" + reason + "'")} " +
            "FROM trait_definitions t JOIN trait_options o ON o.trait_id = t.id WHERE t.name = 'Colour' LIMIT 1";
        await Refused(Insert("ai_suggested", false, null));
        await Refused(Insert("ai_suggested", false, obs.value.Trim('\'')));
        await Refused(Insert("ai_suggested", false, "low", new string('x', 301)));
        Assert.Equal(1, await Exec(w.Db, Insert("ai_suggested", false, "high", "ok")));
        Assert.Equal(1, await Exec(w.Db, Insert("ai_suggested", true, null)));
        Assert.Equal(1, await Exec(w.Db, Insert("typed", true, null)));
    }

    [PostgresFact]
    public async Task Keys_tie_items_to_their_own_project_and_cascades_clean_up()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var other = await w.OtherUserAsync();
        var run = (await w.StartAsync())!;
        var theirRun = (await w.StartAsync(other.Plant, user: other.User, project: other.Project))!;
        await w.StepAsync();

        // An item may not name a plant of another project than its run's.
        await using (var bad = pg.NewContext())
        {
            bad.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = AiWorld.Project, PlantId = other.Plant.PlantId });
            await Assert.ThrowsAsync<DbUpdateException>(() => bad.SaveChangesAsync());
        }
        await using (var bad = pg.NewContext())
        {
            bad.AiRunItems.Add(new AiRunItem { RunId = run.Id, ProjectId = other.Project, PlantId = other.Plant.PlantId });
            await Assert.ThrowsAsync<DbUpdateException>(() => bad.SaveChangesAsync());
        }

        // Deleting a run keeps the observation it wrote and clears the link.
        Assert.Equal(2, await Exec(w.Db, $"UPDATE plant_observations SET ai_run_id = ai_run_id WHERE ai_run_id = '{run.Id}'"));
        await Exec(w.Db, $"DELETE FROM ai_runs WHERE id = '{run.Id}'");
        Assert.Equal(2L, (await Query<long>(w.Db, "SELECT count(*) AS \"Value\" FROM plant_observations WHERE ai_run_id IS NULL AND source = 'ai_suggested'")).Single());
        Assert.Equal(0L, (await Query<long>(w.Db, $"SELECT count(*) AS \"Value\" FROM ai_run_items WHERE run_id = '{run.Id}'")).Single());

        // Deleting a plant takes its items; deleting a project takes its runs; deleting a user too.
        await Exec(w.Db, $"DELETE FROM plant_observations WHERE plant_id = '{other.Plant.PlantId}'");
        await Exec(w.Db, $"DELETE FROM project_items WHERE plant_id = '{other.Plant.PlantId}'");
        Assert.Equal(0L, (await Query<long>(w.Db, $"SELECT count(*) AS \"Value\" FROM ai_run_items WHERE run_id = '{theirRun.Id}'")).Single());
        Assert.Equal(1L, (await Query<long>(w.Db, $"SELECT count(*) AS \"Value\" FROM ai_runs WHERE id = '{theirRun.Id}'")).Single());
        await Exec(w.Db, $"DELETE FROM projects WHERE project_id = '{other.Project}'");
        Assert.Equal(0L, (await Query<long>(w.Db, $"SELECT count(*) AS \"Value\" FROM ai_runs WHERE id = '{theirRun.Id}'")).Single());
        await Exec(w.Db, "DELETE FROM projects WHERE project_id = 'p1'");
        await Exec(w.Db, "DELETE FROM users WHERE \"userId\" = 'u1'");
        Assert.Equal(0L, (await Query<long>(w.Db, "SELECT count(*) AS \"Value\" FROM ai_runs")).Single());
    }

    // ---- a whole step on Postgres ----

    [PostgresFact]
    public async Task A_plant_is_scored_end_to_end_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var run = (await w.StartAsync())!;

        Assert.True(await w.StepAsync());

        await using var read = pg.NewContext();
        var stored = await read.AiRuns.AsNoTracking().SingleAsync(r => r.Id == run.Id);
        Assert.Equal((AiRunStatuses.Done, 1), (stored.Status, stored.DoneItems));
        Assert.Equal(new[] { w.Colour.Id, w.Ripe.Id }.Order(), stored.TraitIds.Order());
        var rows = await read.PlantObservations.AsNoTracking().ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.All(rows, o => Assert.Equal((ObservationSources.AiSuggested, false, "medium", run.Id), (o.Source, o.Confirmed, o.AiConfidence, o.AiRunId)));
        Assert.Equal(1, (await AiRunQueue.UsageTodayAsync(read, AiWorld.User, DateTime.UtcNow, default)).Done);
        // The plant list counts both traits as waiting; its latest values stay empty.
        var listed = (await w.S.Plants.GetPlantsAsync(AiWorld.Project, new PlantListQuery())).Items.Single(p => p.PlantId == w.Plant.PlantId);
        Assert.Equal((2, 0), (listed.PendingSuggestions, listed.Traits.Count));
    }

    [PostgresFact]
    public async Task The_cap_and_pause_work_on_postgres_timestamps()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg, o => o.DailyScorePlantsPerUser = 1);
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);
        await w.StartAsync();
        w.Clock.Advance(TimeSpan.FromSeconds(1));
        var r2 = (await w.StartAsync(second))!;

        await w.StepAsync();
        await w.StepAsync();

        var paused = await w.RunAsync(r2.Id);
        Assert.Equal(AiRunStatuses.PausedCap, paused.Status);
        Assert.False(await w.StepAsync());
        w.Clock.Advance(TimeSpan.FromHours(25));
        Assert.True(await w.StepAsync());
        Assert.Equal(AiRunStatuses.Done, (await w.RunAsync(r2.Id)).Status);
    }

    // ---- one worker ----

    [PostgresFact]
    public async Task The_advisory_lock_lets_only_one_session_hold_it_until_that_one_lets_go()
    {
        using var pg = TestDbContextFactory.CreatePostgres();

        var first = await AiAdvisoryLock.TryAcquireAsync(pg.NewContext(), default);
        Assert.NotNull(first);
        Assert.True(await first!.StillHeldAsync(default));

        var secondDb = pg.NewContext();
        Assert.Null(await AiAdvisoryLock.TryAcquireAsync(secondDb, default));

        await first.DisposeAsync();
        var third = await AiAdvisoryLock.TryAcquireAsync(secondDb, default);
        Assert.NotNull(third);
        await third!.DisposeAsync();
    }

    [PostgresFact]
    public async Task Two_workers_racing_for_one_plant_make_exactly_one_provider_call()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var run = (await w.StartAsync())!;
        var second = new ScriptedAiClient();
        await using var otherDb = pg.NewContext();
        var otherProcessor = w.ProcessorOn(otherDb, second);

        var results = await Task.WhenAll(w.StepAsync(), otherProcessor.RunNextAsync(default));

        Assert.Equal(1, w.Client.Calls.Count + second.Calls.Count);
        Assert.Single(results, r => r);
        await using var read = pg.NewContext();
        Assert.Equal(2, await read.PlantObservations.CountAsync());
        Assert.Equal(AiRunStatuses.Done, (await read.AiRuns.SingleAsync(r => r.Id == run.Id)).Status);
    }

    // ---- locks around the write (F4) ----

    [PostgresFact]
    public async Task A_confirm_that_lands_while_the_worker_waits_for_the_row_lock_is_kept_not_overwritten()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        // An earlier suggestion for Colour from a finished run.
        var earlier = new PlantObservation
        {
            ProjectId = AiWorld.Project, PlantId = w.Plant.PlantId, TraitId = w.Colour.Id, OptionId = w.Colour.Options[1].Id,
            ObservedOn = new DateOnly(2026, 6, 1), Source = ObservationSources.AiSuggested, Confirmed = false, CreatedAt = DateTime.UtcNow,
            AiConfidence = "low", AiReason = "old", ClientId = Guid.NewGuid(),
        };
        w.Db.PlantObservations.Add(earlier);
        await w.Db.SaveChangesAsync();
        await w.StartAsync();

        // While the model "thinks", the breeder's confirm updates the row inside a transaction that is not committed yet.
        await using var breeder = pg.NewContext();
        await using var breederTx = await breeder.Database.BeginTransactionAsync();
        var held = new TaskCompletionSource();
        w.Client.Handler = async (call, _) =>
        {
            await Exec(breeder, $"UPDATE plant_observations SET confirmed = true, ai_confidence = NULL, ai_reason = NULL, confirmed_at = now() WHERE id = {earlier.Id}");
            held.SetResult();
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        var step = Task.Run(() => w.StepAsync());
        await held.Task;
        await Task.Delay(800);
        Assert.False(step.IsCompleted, "the worker must wait for the row lock");
        await breederTx.CommitAsync();
        Assert.True(await step);

        await using var read = pg.NewContext();
        var rows = await read.PlantObservations.AsNoTracking().OrderBy(o => o.Id).ToListAsync();
        var colour = rows.Where(o => o.TraitId == w.Colour.Id).ToList();
        var kept = Assert.Single(colour);
        Assert.Equal((earlier.Id, true, ObservationSources.AiSuggested, w.Colour.Options[1].Id), (kept.Id, kept.Confirmed, kept.Source, kept.OptionId));
        Assert.Equal(ObservationSources.AiSuggested, rows.Single(o => o.TraitId == w.Ripe.Id).Source);
    }

    [PostgresFact]
    public async Task Consent_withdrawn_in_another_session_during_the_call_stops_the_write_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);
        var r1 = (await w.StartAsync())!;
        var r2 = (await w.StartAsync(second))!;
        w.Client.Handler = async (call, _) =>
        {
            await using var other = pg.NewContext();
            Assert.Equal(AiConsentOutcome.Done, await w.ConsentOn(other).SetAsync(AiWorld.User, false, 0, default));
            return AiCallResult.Ok(ScriptedAiClient.Answer(call));
        };

        await w.StepAsync();

        await using var read = pg.NewContext();
        Assert.Empty(await read.PlantObservations.ToListAsync());
        Assert.Equal(AiRunStatuses.Cancelled, (await read.AiRuns.SingleAsync(r => r.Id == r1.Id)).Status);
        Assert.Equal(AiRunStatuses.Cancelled, (await read.AiRuns.SingleAsync(r => r.Id == r2.Id)).Status);
        Assert.All(await read.AiRunItems.ToListAsync(), i => Assert.Equal(AiItemStatuses.Cancelled, i.Status));
        Assert.False(await w.StepAsync());
        Assert.Single(w.Client.Calls);
    }

    [PostgresFact]
    public async Task A_consent_withdrawal_waits_for_a_write_in_progress_and_what_was_written_stays()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        await w.StartAsync();

        // A transaction holds the plant row for update, like another writer; the worker must wait for it, not skip it.
        await using var holder = pg.NewContext();
        await using var holderTx = await holder.Database.BeginTransactionAsync();
        await holder.Database.SqlQueryRaw<int>($"SELECT 1 AS \"Value\" FROM project_items WHERE plant_id = '{w.Plant.PlantId}' FOR UPDATE").ToListAsync();

        var step = Task.Run(() => w.StepAsync());
        await Task.Delay(800);
        Assert.False(step.IsCompleted);
        await holderTx.CommitAsync();
        Assert.True(await step);

        await using var read = pg.NewContext();
        Assert.Equal(2, await read.PlantObservations.CountAsync());
        await w.ConsentOn(read).SetAsync(AiWorld.User, false, 0, default);
        Assert.Equal(2, await read.PlantObservations.CountAsync());
    }

    // ---- the undo guard ----

    [PostgresFact]
    public async Task A_seedling_the_ai_was_asked_about_cannot_be_undone_away()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        await w.StartAsync();
        await w.Db.PlantPhotos.ExecuteDeleteAsync();

        var reason = await SeedsBank.Server.Services.Seeds.SowingUndoGuard.ReasonAsync(w.Db, AiWorld.Project, [w.Plant.PlantId], 0);

        Assert.Equal("1 seedling was already given to the AI.", reason);
        Assert.Null(await SeedsBank.Server.Services.Seeds.SowingUndoGuard.ReasonAsync(w.Db, AiWorld.Project, ["someone-else"], 0));
    }

    // ---- fix round: concurrent starts, lock order, the call record ----

    [PostgresFact]
    public async Task Two_starts_for_the_same_plant_at_once_make_one_run_and_one_run_active_refusal()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);

        async Task<(AiRunDto?, string?)> Start()
        {
            await using var db = pg.NewContext();
            try { return (await w.RunsOn(db).StartPlantRunAsync(AiWorld.User, AiWorld.Project, w.Plant.PlantId, null, default), null); }
            catch (PedigreeException ex) { return (null, ex.Code); }
        }

        var all = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(Start)));

        Assert.Single(all, r => r.Item1 is not null);
        Assert.Equal(5, all.Count(r => r.Item2 == PedigreeCodes.RunActive));
        await using var read = pg.NewContext();
        Assert.Equal(1, await read.AiRuns.CountAsync());
        Assert.Equal(1, await read.AiRunItems.CountAsync());
    }

    [PostgresFact]
    public async Task Concurrent_starts_for_different_plants_respect_the_per_user_queue_limit()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg, o => o.MaxQueuedPlantRunsPerUser = 2);
        var plants = new List<SeedsBank.Server.DTOs.PlantDto> { w.Plant };
        for (var i = 0; i < 4; i++)
        {
            var p = await w.S.FounderAsync(AiWorld.Project);
            await w.AddPhotoAsync(p);
            plants.Add(p);
        }

        async Task<string> Start(SeedsBank.Server.DTOs.PlantDto plant)
        {
            await using var db = pg.NewContext();
            try { await w.RunsOn(db).StartPlantRunAsync(AiWorld.User, AiWorld.Project, plant.PlantId, null, default); return "ok"; }
            catch (PedigreeException ex) { return ex.Code; }
        }

        var all = await Task.WhenAll(plants.Select(p => Task.Run(() => Start(p))));

        Assert.Equal(2, all.Count(r => r == "ok"));
        Assert.Equal(3, all.Count(r => r == PedigreeCodes.QueueFull));
        await using var read = pg.NewContext();
        Assert.Equal(2, await read.AiRuns.CountAsync());
    }

    [PostgresFact]
    public async Task A_consent_withdrawal_and_a_write_for_the_same_user_at_once_never_deadlock()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        for (var round = 0; round < 6; round++)
        {
            var w = await WorldAsync(pg);
            var run = (await w.StartAsync())!;
            await using var other = pg.NewContext();

            var write = Task.Run(() => w.StepAsync());
            var withdraw = Task.Run(() => w.ConsentOn(other).SetAsync(AiWorld.User, false, 0, default));
            var done = Task.WhenAll(write, withdraw);
            Assert.Same(done, await Task.WhenAny(done, Task.Delay(TimeSpan.FromSeconds(60))));
            await done;

            // Either the write won (rows stay, the run is done) or the withdrawal did (nothing written, run cancelled).
            await using var read = pg.NewContext();
            var status = (await read.AiRuns.SingleAsync(r => r.Id == run.Id)).Status;
            var rows = await read.PlantObservations.CountAsync();
            Assert.True((status == AiRunStatuses.Done && rows == 2) || (status == AiRunStatuses.Cancelled && rows == 0), $"round {round}: {status} {rows} items=" + string.Join(",", (await read.AiRunItems.ToListAsync()).Select(i => i.Status + "/" + i.ErrorCode)) + $" calls={w.Client.Calls.Count} consent={(await read.Users.SingleAsync(u => u.UserId == AiWorld.User)).AiConsentAt}");
            await Exec(read, "TRUNCATE users, projects CASCADE");
        }
    }

    [PostgresFact]
    public async Task The_call_record_survives_retry_cancel_and_deleting_the_run_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg, o => { o.MaxAttempts = 1; o.DailyScorePlantsPerUser = 5; });
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var run = (await w.StartAsync())!;
        await w.StepAsync();
        await w.Runs.RetryFailedAsync(AiWorld.User, AiWorld.Project, run.Id, default);
        await w.Runs.CancelAsync(AiWorld.Project, run.Id, default);
        await Exec(w.Db, $"DELETE FROM ai_runs WHERE id = '{run.Id}'");
        await Exec(w.Db, $"DELETE FROM project_items WHERE plant_id = '{w.Plant.PlantId}'");

        await using var read = pg.NewContext();
        Assert.Equal(new AiUsageToday(0, 1), await AiRunQueue.UsageTodayAsync(read, AiWorld.User, DateTime.UtcNow, default));
    }

    [PostgresFact]
    public async Task Concurrent_retries_respect_the_per_user_queue_limit()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg, o => { o.MaxAttempts = 1; o.MaxQueuedPlantRunsPerUser = 2; o.MaxQueuedPlantsPerUser = 150; });
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var runs = new List<AiRunDto>();
        for (var i = 0; i < 4; i++)
        {
            var plant = i == 0 ? w.Plant : await w.S.FounderAsync(AiWorld.Project);
            if (i > 0) await w.AddPhotoAsync(plant);
            runs.Add((await w.StartAsync(plant))!);
            await w.StepAsync();
            Assert.Equal(AiRunStatuses.DoneWithErrors, (await w.RunAsync(runs[i].Id)).Status);
        }

        async Task<string> Retry(Guid id)
        {
            await using var db = pg.NewContext();
            try { await w.RunsOn(db).RetryFailedAsync(AiWorld.User, AiWorld.Project, id, default); return "ok"; }
            catch (PedigreeException ex) { return ex.Code; }
        }

        var all = await Task.WhenAll(runs.Select(r => Task.Run(() => Retry(r.Id))));

        Assert.Equal(2, all.Count(r => r == "ok"));
        Assert.Equal(2, all.Count(r => r == PedigreeCodes.QueueFull));
        await using var read = pg.NewContext();
        Assert.Equal(2, await read.AiRuns.CountAsync(r => r.Status == AiRunStatuses.Queued));
    }

    [PostgresFact]
    public async Task A_withdrawal_that_commits_while_a_start_or_a_retry_waits_for_the_lock_stops_it()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg, o => o.MaxAttempts = 1);
        w.Client.Handler = (_, _) => Task.FromResult(AiCallResult.Fail(AiFailure.Timeout));
        var failed = (await w.StartAsync())!;
        await w.StepAsync();
        w.Client.Handler = null;
        var second = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(second);

        // Another session withdraws consent and has not committed yet: it holds the user row.
        await using var other = pg.NewContext();
        await using var tx = await other.Database.BeginTransactionAsync();
        await Exec(other, $"UPDATE users SET ai_consent_at = NULL, ai_consent_version = NULL, ai_consent_notice = NULL WHERE \"userId\" = '{AiWorld.User}'");

        await using var startDb = pg.NewContext();
        await using var retryDb = pg.NewContext();
        var start = Task.Run(() => w.RunsOn(startDb).StartPlantRunAsync(AiWorld.User, AiWorld.Project, second.PlantId, null, default));
        var retry = Task.Run(() => w.RunsOn(retryDb).RetryFailedAsync(AiWorld.User, AiWorld.Project, failed.Id, default));
        await Task.Delay(800);
        Assert.False(start.IsCompleted);
        Assert.False(retry.IsCompleted);
        await tx.CommitAsync();

        await Assert.ThrowsAsync<PedigreeException>(() => start);
        await Assert.ThrowsAsync<PedigreeException>(() => retry);
        await using var read = pg.NewContext();
        Assert.Equal(1, await read.AiRuns.CountAsync());
        Assert.Equal(AiRunStatuses.DoneWithErrors, (await read.AiRuns.SingleAsync()).Status);
    }

    // ---- the "it is ready" email and Home (C5) ----

    private sealed class CountingOutbox : SeedsBank.Server.Email.IEmailOutbox
    {
        private int _count;
        public int Count => _count;
        public void Enqueue(SeedsBank.Server.Email.EmailMessage message) => Interlocked.Increment(ref _count);
    }

    [PostgresFact]
    public async Task Workers_that_look_at_the_same_moment_send_one_email_per_run_and_home_lists_the_run()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        var run = Run(AiRunKinds.Score, AiRunStatuses.Done, w.Plant.PopulationId);
        run.NotifyEmail = true;
        run.FinishedAt = run.QueuedAt = w.Clock.GetUtcNow().UtcDateTime;
        w.Db.AiRuns.Add(run);
        await w.Db.SaveChangesAsync();
        var outbox = new CountingOutbox();
        var email = Microsoft.Extensions.Options.Options.Create(new SeedsBank.Server.Email.EmailOptions { Host = "smtp.example", AppUrl = "https://seeds.example" });

        var sent = await Task.WhenAll(Enumerable.Range(0, 6).Select(async _ =>
        {
            await using var db = pg.NewContext();
            return await new AiRunNotifier(db, w.ConsentOn(db), outbox, email, w.Clock,
                Microsoft.Extensions.Logging.Abstractions.NullLogger<AiRunNotifier>.Instance).SendDueAsync(default);
        }));

        Assert.Equal(1, sent.Sum());
        Assert.Equal(1, outbox.Count);

        await w.Db.AiRuns.ExecuteUpdateAsync(u => u.SetProperty(r => r.FinishedAt, DateTime.UtcNow));
        await using var homeDb = pg.NewContext();
        var shown = Assert.Single((await new SeedsBank.Server.Services.HomeService(homeDb).GetSummaryAsync(AiWorld.User)).AiRuns);
        Assert.Equal(run.Id, shown.RunId);
    }

    [PostgresFact]
    public async Task The_notified_at_migration_keeps_existing_runs_both_ways()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var w = await WorldAsync(pg);
        w.Db.AiRuns.Add(Run(AiRunKinds.Score, AiRunStatuses.Done, w.Plant.PopulationId));
        await w.Db.SaveChangesAsync();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();

        await migrator.MigrateAsync("20261231235212_AllowHeldAiItems");
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM ai_runs")).Single());
        await migrator.MigrateAsync("20270102184113_AddAiRunNotifiedAt");
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM ai_runs WHERE notified_at IS NULL")).Single());
    }
}
