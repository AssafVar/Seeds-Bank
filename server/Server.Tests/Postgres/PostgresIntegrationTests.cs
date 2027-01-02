using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Moq;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Runs against a real Postgres (TEST_POSTGRES); see PostgresFactAttribute.
// Each test gets its own freshly migrated database.
public class PostgresIntegrationTests
{
    private static SeedsBank.Server.Hosting.ILoginThrottle Throttle() =>
        new SeedsBank.Server.Hosting.LoginThrottle(
            Microsoft.Extensions.Options.Options.Create(new SeedsBank.Server.Hosting.LoginThrottleOptions()), TimeProvider.System);

    private static async Task<(TestServices Services, string ProjectId)> NewProjectAsync(PostgresTestDb pg, string projectId = "p1")
    {
        var s = new TestServices(pg.NewContext());
        await s.ProjectAsync("u1", projectId);
        return (s, projectId);
    }

    [PostgresFact]
    public void Migrations_apply_and_the_model_has_no_pending_changes()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        using var db = pg.NewContext();

        Assert.Empty(db.Database.GetPendingMigrations());
        Assert.Equal(
            new[] { "20261128151711_InitialPostgres", "20261128194157_AddHomeSummaryIndexes", "20261130170115_AddFieldWorkLogNote", "20261130200745_AddUserSecurityStamp", "20261201152958_AddTraitsAndObservations", "20261201173934_DropLegacyTraitColumns", "20261202152749_AddSelectionTargetsAndDecisions", "20261204170732_AddPollinationsAndSeedLots",
            "20261204200456_AddSowings", "20261213185952_AddPlantPhotos", "20261213214031_AddStorageDeletionOutbox", "20261214203230_AddObservationClientId", "20261226140351_AddAiConsentAndTraitAiFields", "20261230184820_AddAiRuns", "20261231191359_AddAiProposalColumns", "20261231235212_AllowHeldAiItems", "20270102184113_AddAiRunNotifiedAt" },
            db.Database.GetAppliedMigrations());
        Assert.False(db.Database.HasPendingModelChanges());
    }

    [PostgresFact]
    public async Task Parallel_CreatePlants_on_one_line_gives_unique_gap_free_tags()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (setup, projectId) = await NewProjectAsync(pg);
        setup.Db.Dispose();

        const int workers = 6;
        const int perCall = 5;
        var results = await Task.WhenAll(Enumerable.Range(0, workers).Select(async _ =>
        {
            await using var db = pg.NewContext();
            var s = new TestServices(db);
            return await s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Count = perCall });
        }));

        var tags = results.SelectMany(r => r.Plants).Select(p => p.Tag).ToList();
        Assert.Equal(workers * perCall, tags.Count);
        Assert.Equal(tags.Count, tags.Distinct(StringComparer.OrdinalIgnoreCase).Count());

        var expected = Enumerable.Range(1, workers * perCall).Select(n => $"P-{n:000}").OrderBy(t => t).ToList();
        Assert.Equal(expected, tags.OrderBy(t => t).ToList());

        await using var check = pg.NewContext();
        Assert.Equal(workers * perCall + 1, (await check.Lines.SingleAsync(l => l.IsFounders)).NextSeq);
    }

    [PostgresFact]
    public async Task Parallel_creates_with_the_same_custom_tag_leave_one_plant_and_conflicts_for_the_rest()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (setup, projectId) = await NewProjectAsync(pg);
        setup.Db.Dispose();

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 5).Select(async _ =>
        {
            await using var db = pg.NewContext();
            var s = new TestServices(db);
            try
            {
                await s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "Dup-1" });
                return (PedigreeException?)null;
            }
            catch (PedigreeException ex)
            {
                return ex;
            }
        }));

        Assert.Equal(1, outcomes.Count(o => o is null));
        Assert.All(outcomes.Where(o => o is not null), o => Assert.Equal(409, o!.StatusCode));
        await using var check = pg.NewContext();
        Assert.Equal(1, await check.ProjectItems.CountAsync(i => i.Tag == "Dup-1"));
    }

    [PostgresFact]
    public async Task A_unique_index_violation_is_a_database_error_and_the_service_maps_it_to_409()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);
        var first = await s.FounderAsync(projectId, tag: "Alpha");

        // Straight to the database, bypassing the service's pre-check: the index itself refuses.
        await using (var raw = pg.NewContext())
        {
            raw.ProjectItems.Add(new ProjectItem { PlantId = "x1", ProjectId = projectId, Tag = "ALPHA", PopulationId = (await raw.ProjectItems.AsNoTracking().SingleAsync(i => i.PlantId == first.PlantId)).PopulationId });
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => raw.SaveChangesAsync());
            Assert.Equal(PostgresErrorCodes.UniqueViolation, Assert.IsType<PostgresException>(ex.InnerException).SqlState);
        }

        // Through the service: a fixed-text 409, no SQL.
        var conflict = await Assert.ThrowsAsync<PedigreeException>(
            () => s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "alpha" }));
        Assert.Equal(409, conflict.StatusCode);
        Assert.Equal(PedigreeCodes.TagTaken, conflict.Code);
    }

    [PostgresFact]
    public async Task Duplicate_project_id_is_a_409_through_the_unique_key()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);

        var ex = await Assert.ThrowsAsync<PedigreeException>(() => s.ProjectAsync("u1", projectId));
        Assert.Equal(409, ex.StatusCode);
    }

    [PostgresFact]
    public async Task Email_login_and_signup_ignore_case()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var jwt = new Mock<IJwtTokenService>();
        jwt.Setup(j => j.GenerateToken(It.IsAny<User>())).Returns("token");
        var auth = new AuthService(db, jwt.Object, Throttle());

        Assert.True(await auth.SignupAsync(new SignupRequest { Email = "Casey@Example.com", Password = "hunter22" }));

        var login = await auth.LoginAsync(new LoginRequest { Email = "casey@EXAMPLE.com", Password = "hunter22" });
        Assert.NotNull(login);
        Assert.Equal((await db.Users.SingleAsync()).UserId, login!.UserId);

        Assert.False(await auth.SignupAsync(new SignupRequest { Email = "CASEY@example.COM", Password = "other-pass1" }));
    }

    [PostgresFact]
    public async Task Tags_and_line_names_are_unique_ignoring_case()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);

        await s.FounderAsync(projectId, tag: "Roma-1");
        var tagClash = await Assert.ThrowsAsync<PedigreeException>(
            () => s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "ROMA-1" }));
        Assert.Equal(409, tagClash.StatusCode);

        await s.Lines.CreateLineAsync(projectId, new CreateLineRequest { Name = "Cherry" });
        var nameClash = await Assert.ThrowsAsync<PedigreeException>(
            () => s.Lines.CreateLineAsync(projectId, new CreateLineRequest { Name = "CHERRY" }));
        Assert.Equal(409, nameClash.StatusCode);
        Assert.Equal(PedigreeCodes.LineNameTaken, nameClash.Code);

        // The indexes themselves are case-insensitive too (citext), not just the pre-checks.
        await using var raw = pg.NewContext();
        raw.Lines.Add(new Line { ProjectId = projectId, Name = "cherry", Code = "ZZ" });
        var ex = await Assert.ThrowsAsync<DbUpdateException>(() => raw.SaveChangesAsync());
        Assert.Equal(PostgresErrorCodes.UniqueViolation, Assert.IsType<PostgresException>(ex.InnerException).SqlState);
    }

    [PostgresFact]
    public async Task Plant_search_by_LIKE_ignores_case_and_escapes_wildcards()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);
        await s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "Tomato-A" });
        await s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "Tomato-B" });
        await s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "Pepper_x" });
        await s.Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = "Pepperxx" });

        async Task<string[]> Find(string q) =>
            (await s.Plants.GetPlantsAsync(projectId, new PlantListQuery { Q = q })).Items.Select(i => i.Tag).OrderBy(t => t).ToArray();

        Assert.Equal(new[] { "Tomato-A", "Tomato-B" }, await Find("TOMATO"));
        Assert.Equal(new[] { "Tomato-A" }, await Find("tomato-a"));
        // An underscore is a literal, not "any one character".
        Assert.Equal(new[] { "Pepper_x" }, await Find("r_x"));
        Assert.Empty(await Find("r_z"));
        // A percent sign is a literal too: no tag contains one.
        Assert.Empty(await Find("%"));
        // A literal backslash is escaped, not taken as the escape character.
        Assert.Empty(await Find("\\"));
    }

    [PostgresFact]
    public async Task Work_log_journal_pages_sub_field_logs_with_totals_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (_, projectId) = await NewProjectAsync(pg);
        int parentId;
        await using (var db = pg.NewContext())
        {
            var now = new DateTime(2026, 6, 1, 8, 0, 0);
            var worker = new Worker { Name = "Alice", HourlyRate = 10, CreatedAt = now };
            var parent = new Field { ProjectId = projectId, Name = "North-2", VerticesJson = "[]", CreatedAt = now };
            var other = new Field { ProjectId = projectId, Name = "Other", VerticesJson = "[]", CreatedAt = now };
            db.AddRange(worker, parent, other);
            await db.SaveChangesAsync();
            var sub = new Field { ProjectId = projectId, Name = "A", VerticesJson = "[]", ParentFieldId = parent.Id, CreatedAt = now };
            db.Fields.Add(sub);
            await db.SaveChangesAsync();
            parentId = parent.Id;
            // Three logs on the same day so the order relies on the createdAt/id tie-break.
            foreach (var (field, hours, minute) in new[] { (parent, 1.0, 1), (sub, 2.0, 2), (sub, 3.0, 3) })
            {
                db.FieldWorkLogs.Add(new FieldWorkLog
                {
                    FieldId = field.Id, WorkerId = worker.Id, WorkDate = new DateTime(2026, 6, 1),
                    HoursWorked = hours, HourlyRateAtEntry = 12.5, Note = $"n{hours}", CreatedAt = now.AddMinutes(minute),
                });
            }
            db.FieldWorkLogs.Add(new FieldWorkLog
            {
                FieldId = other.Id, WorkerId = worker.Id, WorkDate = new DateTime(2026, 6, 2), HoursWorked = 9, HourlyRateAtEntry = 10, CreatedAt = now,
            });
            await db.SaveChangesAsync();
        }

        await using var read = pg.NewContext();
        var service = new FieldWorkLogService(read);
        var first = await service.GetByFieldAsync(projectId, parentId, true, 1, 2);
        var second = await service.GetByFieldAsync(projectId, parentId, true, 2, 2);
        var ownOnly = await service.GetByFieldAsync(projectId, parentId, false, 1, 2);

        Assert.Equal(3, first.TotalCount);
        Assert.Equal(6, first.TotalHours);
        Assert.Equal(75, first.TotalCost);
        Assert.Equal(new[] { 3.0, 2.0 }, first.Items.Select(l => l.HoursWorked));
        Assert.Equal(new[] { "A", "A" }, first.Items.Select(l => l.FieldName));
        Assert.Equal("Alice", first.Items[0].WorkerName);
        Assert.Equal("n3", first.Items[0].Note);
        Assert.Equal(1.0, Assert.Single(second.Items).HoursWorked);
        Assert.Equal(1, ownOnly.TotalCount);
        Assert.Equal(12.5, ownOnly.TotalCost);
    }

    [PostgresFact]
    public async Task DateTime_values_round_trip_and_serialize_without_an_offset()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var utc = new DateTime(2026, 3, 4, 5, 6, 7, DateTimeKind.Utc).AddTicks(1234560);
        var unspecified = new DateTime(2026, 7, 8, 9, 10, 11, DateTimeKind.Unspecified).AddTicks(7654320);
        var calendarDate = new DateTime(2026, 5, 20);

        int utcId, unspecifiedId;
        await using (var db = pg.NewContext())
        {
            var a = new Worker { Name = "Utc", CreatedAt = utc };
            var b = new Worker { Name = "Unspecified", CreatedAt = unspecified };
            db.Workers.AddRange(a, b);
            await db.SaveChangesAsync();
            utcId = a.Id;
            unspecifiedId = b.Id;
            db.FieldWorkLogs.Add(new FieldWorkLog
            {
                Field = new Field { ProjectId = "p", Name = "F", VerticesJson = "[]", CreatedAt = utc },
                WorkerId = a.Id,
                WorkDate = calendarDate,
                HoursWorked = 1,
                CreatedAt = utc,
            });
            db.Projects.Add(new Project { ProjectId = "p", UserId = "u", ProjectName = "n", PlantType = "t", StartDate = utc, LastUpdate = utc });
            await db.SaveChangesAsync();
        }

        await using var read = pg.NewContext();
        var gotUtc = (await read.Workers.AsNoTracking().SingleAsync(w => w.Id == utcId)).CreatedAt;
        var gotUnspecified = (await read.Workers.AsNoTracking().SingleAsync(w => w.Id == unspecifiedId)).CreatedAt;
        var gotDate = (await read.FieldWorkLogs.AsNoTracking().SingleAsync()).WorkDate;

        // Wall-clock values come back unchanged; reads are Kind Unspecified, as with MySQL.
        Assert.Equal(utc.Ticks, gotUtc.Ticks);
        Assert.Equal(unspecified.Ticks, gotUnspecified.Ticks);
        Assert.Equal(DateTimeKind.Unspecified, gotUtc.Kind);
        Assert.Equal(DateTimeKind.Unspecified, gotUnspecified.Kind);
        Assert.Equal(calendarDate, gotDate);

        // JSON shape: no "Z", no offset.
        Assert.Equal("\"2026-03-04T05:06:07.123456\"", JsonSerializer.Serialize(gotUtc));
        Assert.Equal("\"2026-05-20T00:00:00\"", JsonSerializer.Serialize(gotDate));
    }

    [PostgresFact]
    public async Task The_database_stamps_created_at_in_utc_when_a_plant_is_inserted_without_one()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);
        var plant = await s.FounderAsync(projectId);

        var before = DateTime.UtcNow;
        await using var db = pg.NewContext();
        var populationId = (await db.ProjectItems.AsNoTracking().SingleAsync(i => i.PlantId == plant.PlantId)).PopulationId;
        await db.Database.ExecuteSqlInterpolatedAsync(
            $"INSERT INTO project_items (plant_id, project_id, tag, population_id) VALUES ('raw1', {projectId}, 'RAW-1', {populationId})");

        var stamped = (await db.ProjectItems.AsNoTracking().SingleAsync(i => i.PlantId == "raw1")).CreatedAt;
        Assert.InRange(stamped, before.AddMinutes(-5), DateTime.UtcNow.AddMinutes(5));
    }

    [PostgresFact]
    public async Task Deleting_a_project_removes_its_whole_tree()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);
        var mother = await s.FounderAsync(projectId);
        var father = await s.FounderAsync(projectId);
        await s.CrossAsync(projectId, mother, father, newLineName: "Cross", count: 3);
        await s.Lines.CreateLineAsync(projectId, new CreateLineRequest { Name = "Spare" });
        await s.Db.SaveChangesAsync();

        await using (var seen = pg.NewContext())
        {
            Assert.Equal(5, await seen.ProjectItems.CountAsync());
            Assert.Equal(3, await seen.Lines.CountAsync());
            Assert.NotEqual(0, await seen.LineOrigins.CountAsync());
        }

        await using (var db = pg.NewContext())
        {
            db.Projects.Remove(await db.Projects.SingleAsync(p => p.ProjectId == projectId));
            await db.SaveChangesAsync();
        }

        await using var after = pg.NewContext();
        Assert.Equal(0, await after.ProjectItems.CountAsync());
        Assert.Equal(0, await after.Populations.CountAsync());
        Assert.Equal(0, await after.Lines.CountAsync());
        Assert.Equal(0, await after.LineOrigins.CountAsync());
    }

    [PostgresFact]
    public async Task Parallel_signups_with_the_same_email_in_different_case_leave_exactly_one_user()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var jwt = new Mock<IJwtTokenService>();
        var gate = new TaskCompletionSource();

        var tasks = Enumerable.Range(0, 6).Select(n => Task.Run(async () =>
        {
            await using var db = pg.NewContext();
            await db.Database.OpenConnectionAsync();
            var auth = new AuthService(db, jwt.Object, Throttle());
            await gate.Task;
            var email = n % 2 == 0 ? "Race@Example.com" : "RACE@example.COM";
            return await auth.SignupAsync(new SignupRequest { Email = email, Password = "hunter22x" });
        })).ToList();
        gate.SetResult();
        var results = await Task.WhenAll(tasks);

        Assert.Equal(1, results.Count(r => r));
        await using var check = pg.NewContext();
        Assert.Equal(1, await check.Users.CountAsync());
    }

    [PostgresFact]
    public async Task The_users_email_index_refuses_a_duplicate_in_another_case()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        db.Users.AddRange(
            new User { UserId = "a", Email = "x@example.com", Password = "p" },
            new User { UserId = "b", Email = "X@EXAMPLE.COM", Password = "p" });
        var ex = await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        var pgEx = Assert.IsType<PostgresException>(ex.InnerException);
        Assert.Equal(PostgresErrorCodes.UniqueViolation, pgEx.SqlState);
        Assert.Equal("IX_users_email", pgEx.ConstraintName);
    }

    [PostgresFact]
    public async Task Too_long_citext_values_are_rejected_by_the_database()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (s, projectId) = await NewProjectAsync(pg);
        var plant = await s.FounderAsync(projectId);
        var populationId = (await s.Db.ProjectItems.AsNoTracking().SingleAsync(i => i.PlantId == plant.PlantId)).PopulationId;

        async Task AssertCheckViolation(Action<AppDbContext> add, string constraint)
        {
            await using var db = pg.NewContext();
            add(db);
            var ex = await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
            var pgEx = Assert.IsType<PostgresException>(ex.InnerException);
            Assert.Equal(PostgresErrorCodes.CheckViolation, pgEx.SqlState);
            Assert.Equal(constraint, pgEx.ConstraintName);
        }

        await AssertCheckViolation(db => db.ProjectItems.Add(new ProjectItem
            { PlantId = "long1", ProjectId = projectId, Tag = new string('t', 41), PopulationId = populationId }), "CK_project_items_tag_length");
        await AssertCheckViolation(db => db.Lines.Add(new Line
            { ProjectId = projectId, Name = new string('n', 101), Code = "OK" }), "CK_lines_name_length");
        await AssertCheckViolation(db => db.Lines.Add(new Line
            { ProjectId = projectId, Name = "Fine", Code = "TOOLONG" }), "CK_lines_code_length");

        // At the limit is fine.
        await using var ok = pg.NewContext();
        ok.ProjectItems.Add(new ProjectItem { PlantId = "ok1", ProjectId = projectId, Tag = new string('t', 40), PopulationId = populationId });
        ok.Lines.Add(new Line { ProjectId = projectId, Name = new string('n', 100), Code = "ABCDEF" });
        await ok.SaveChangesAsync();
    }

    [PostgresFact]
    public async Task Field_board_attention_and_recent_work_run_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var (_, projectId) = await NewProjectAsync(pg);
        var today = new DateTime(2026, 6, 14);
        int northId, lateId;
        await using (var db = pg.NewContext())
        {
            var now = new DateTime(2026, 6, 1, 8, 0, 0);
            var worker = new Worker { Name = "Dana", HourlyRate = 18, CreatedAt = now };
            var north = new Field { ProjectId = projectId, Name = "North", VerticesJson = "[]", CreatedAt = now };
            db.AddRange(worker, north);
            await db.SaveChangesAsync();
            Field Sub(string name, string? status, DateTime? sow, DateTime? harvest, string? variety) => new()
            {
                ProjectId = projectId, Name = name, VerticesJson = "[]", ParentFieldId = north.Id, PlantSpacing = 0.5, RowSpacing = 1,
                Status = status, SowingDate = sow, HarvestDate = harvest, Variety = variety, CreatedAt = now,
            };
            var late = Sub("Late", "growing", today.AddDays(-60), today.AddDays(-1), "Roma");
            var soon = Sub("Soon", "growing", today.AddDays(-60), today.AddDays(14), "Roma");
            var blank = Sub("Blank", "sown", null, null, "  ");
            var fine = Sub("Fine", "growing", today.AddDays(-10), today.AddDays(15), "Roma");
            var done = Sub("Done", "harvested", today.AddDays(-90), today.AddDays(-30), null);
            db.Fields.AddRange(late, soon, blank, fine, done);
            await db.SaveChangesAsync();
            db.FieldWorkLogs.Add(new FieldWorkLog { FieldId = late.Id, WorkerId = worker.Id, WorkDate = today, HoursWorked = 2, HourlyRateAtEntry = 18, Note = "tied", CreatedAt = now });
            db.FieldWorkLogs.Add(new FieldWorkLog { FieldId = north.Id, WorkerId = worker.Id, WorkDate = today.AddDays(-1), HoursWorked = 1, HourlyRateAtEntry = 18, CreatedAt = now });
            await db.SaveChangesAsync();
            (northId, lateId) = (north.Id, late.Id);
        }

        await using var read = pg.NewContext();
        var service = new FieldBoardService(read);
        var board = await service.GetBoardAsync("u1", projectId, 1, 20, today);
        var logs = await service.GetRecentWorkLogsAsync("u1", null, 10);

        Assert.Equal(new[] { northId }, board.Items.Select(f => f.Id));
        Assert.Equal(5, board.Items[0].SubFields.Count);
        Assert.Equal(3, board.AttentionCount);
        Assert.Equal(new[] { "Late", "Soon", "Blank" }, board.Attention.Select(a => a.FieldName));
        Assert.Equal(new[] { "no-sowing-date", "no-variety" }, board.Attention[2].Codes);
        Assert.Equal(new[] { lateId, northId }, logs.Select(l => l.FieldId));
        Assert.Equal((northId, "North", "Tomatoes"), (logs[0].TopFieldId, logs[0].TopFieldName, logs[0].ProjectName));
    }

    private static AuthService AuthOn(AppDbContext db)
    {
        var jwt = new Mock<IJwtTokenService>();
        jwt.Setup(j => j.GenerateToken(It.IsAny<User>())).Returns("token");
        return new AuthService(db, jwt.Object, Throttle());
    }

    [PostgresFact]
    public async Task Deleting_an_account_removes_the_user_only_and_a_project_owner_is_refused()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using (var setup = pg.NewContext())
        {
            var auth = AuthOn(setup);
            Assert.True(await auth.SignupAsync(new SignupRequest { Email = "free@example.com", Password = "hunter22" }));
            Assert.True(await auth.SignupAsync(new SignupRequest { Email = "owner@example.com", Password = "hunter22" }));
        }
        string freeId, ownerId;
        await using (var read = pg.NewContext())
        {
            freeId = (await read.Users.SingleAsync(u => u.Email == "free@example.com")).UserId;
            ownerId = (await read.Users.SingleAsync(u => u.Email == "owner@example.com")).UserId;
            await new TestServices(read).ProjectAsync(ownerId, "owned-project");
        }

        await using (var db = pg.NewContext())
        {
            var refused = await AuthOn(db).DeleteAccountAsync(ownerId, "hunter22");
            Assert.Equal(DeleteAccountOutcome.OwnsProjects, refused.Outcome);
            Assert.Equal(1, refused.ProjectCount);
        }
        await using (var db = pg.NewContext())
        {
            Assert.Equal(DeleteAccountOutcome.Deleted, (await AuthOn(db).DeleteAccountAsync(freeId, "hunter22")).Outcome);
        }

        await using var check = pg.NewContext();
        Assert.Equal(new[] { ownerId }, await check.Users.Select(u => u.UserId).ToListAsync());
        Assert.Equal(1, await check.Projects.CountAsync());
    }

    [PostgresFact]
    public async Task Two_admins_deleting_themselves_at_once_never_leave_zero_admins()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using (var setup = pg.NewContext())
        {
            var auth = AuthOn(setup);
            await auth.SignupAsync(new SignupRequest { Email = "one@example.com", Password = "hunter22" });
            await auth.SignupAsync(new SignupRequest { Email = "two@example.com", Password = "hunter22" });
            foreach (var u in await setup.Users.ToListAsync()) u.IsAdmin = true;
            await setup.SaveChangesAsync();
        }
        var ids = await pg.NewContext().Users.Select(u => u.UserId).ToListAsync();
        var gate = new TaskCompletionSource();

        var tasks = ids.Select(id => Task.Run(async () =>
        {
            await using var db = pg.NewContext();
            await db.Database.OpenConnectionAsync();
            var auth = AuthOn(db);
            await gate.Task;
            // The loser's serialization failure is retried inside the service, so it gets a
            // clean last-admin answer rather than an exception (a 500 to the client).
            return (await auth.DeleteAccountAsync(id, "hunter22")).Outcome;
        })).ToList();
        gate.SetResult();
        var outcomes = await Task.WhenAll(tasks);

        await using var check = pg.NewContext();
        Assert.True(await check.Users.AnyAsync(u => u.IsAdmin));
        Assert.Equal(1, outcomes.Count(o => o == DeleteAccountOutcome.Deleted));
        Assert.Equal(1, outcomes.Count(o => o == DeleteAccountOutcome.LastAdmin));
    }

    [PostgresFact]
    public async Task The_security_stamp_migration_gives_existing_users_their_own_stamp()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<Microsoft.EntityFrameworkCore.Migrations.IMigrator>();
        await migrator.MigrateAsync("20261130170115_AddFieldWorkLogNote");
        await db.Database.ExecuteSqlRawAsync(
            "INSERT INTO users (\"userId\", email, password, \"isAdmin\") VALUES ('a','a@example.com','p',false),('b','b@example.com','p',false)");

        await migrator.MigrateAsync();

        var stamps = await db.Users.AsNoTracking().Select(u => u.SecurityStamp).ToListAsync();
        Assert.Equal(2, stamps.Count);
        Assert.All(stamps, s => Assert.Equal(32, s.Length));
        Assert.Equal(2, stamps.Distinct().Count());
    }

}

// Counts the SQL commands one context sends.
internal sealed class CommandCounter : Microsoft.EntityFrameworkCore.Diagnostics.DbCommandInterceptor
{
    public int Count { get; private set; }

    public override async ValueTask<Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
        System.Data.Common.DbCommand command,
        Microsoft.EntityFrameworkCore.Diagnostics.CommandEventData eventData,
        Microsoft.EntityFrameworkCore.Diagnostics.InterceptionResult<System.Data.Common.DbDataReader> result,
        CancellationToken cancellationToken = default)
    {
        Count++;
        return await base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
    }
}

public class HomeSummaryPostgresTests
{
    private static async Task<(int Commands, SeedsBank.Server.DTOs.HomeSummaryDto Home)> SummaryOfAsync(PostgresTestDb pg)
    {
        var counter = new CommandCounter();
        await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
        var home = await new HomeService(db).GetSummaryAsync("u1");
        return (counter.Count, home);
    }

    private static async Task AddProjectsAsync(PostgresTestDb pg, int from, int to)
    {
        await using var db = pg.NewContext();
        var s = new TestServices(db);
        for (var i = from; i < to; i++)
        {
            await s.ProjectAsync("u1", $"p{i:00}");
            await s.FounderAsync($"p{i:00}");
            db.Fields.Add(new Field { ProjectId = $"p{i:00}", Name = $"F{i}", VerticesJson = "[]", CreatedAt = DateTime.UtcNow });
        }
        await db.SaveChangesAsync();
    }

    [PostgresFact]
    public async Task The_summary_translates_and_uses_the_same_number_of_commands_for_2_and_30_projects()
    {
        using var pg = TestDbContextFactory.CreatePostgres();

        await AddProjectsAsync(pg, 0, 2);
        var (few, fewHome) = await SummaryOfAsync(pg);

        await AddProjectsAsync(pg, 2, 30);
        var (many, manyHome) = await SummaryOfAsync(pg);

        Assert.Equal(2, fewHome.ProjectCount);
        Assert.Equal(30, manyHome.ProjectCount);
        Assert.Equal(30, manyHome.PlantCount);
        Assert.Equal(12, manyHome.Projects.Count);
        Assert.Equal(10, manyHome.RecentActivity.Count);
        Assert.Equal(few, many);
        Assert.True(many <= 8, $"The summary sent {many} commands; the plan allows 8.");
    }
}
