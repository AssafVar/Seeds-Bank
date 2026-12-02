using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Selection targets and decisions against a real Postgres: the CHECKs, the
// composite foreign keys (including the hand-written ones), the cascades, the
// delete-on-move and the migration. Raw SQL here plays a buggy or hostile
// writer that skips the services.
public class SelectionPostgresTests
{
    private sealed class Fixture
    {
        public PostgresTestDb Pg = null!;
        public TestServices S = null!;
        public string P = "p1";
        public PlantDto A = null!;
        public PlantDto B = null!;
        public CreatePlantsResponse F1 = null!;
        public TraitDto Weight = null!;
        public TraitDto Colour = null!;
        public TraitDto Other = null!;
        public TraitDto Scale = null!;
        public TraitDto Flag = null!;
    }

    private static async Task<Fixture> NewAsync(PostgresTestDb pg)
    {
        var f = new Fixture { Pg = pg, S = new TestServices(pg.NewContext()) };
        await f.S.ProjectAsync("u1", f.P);
        f.A = await f.S.FounderAsync(f.P);
        f.B = await f.S.FounderAsync(f.P);
        f.F1 = await f.S.CrossAsync(f.P, f.A, f.B, "Roma", count: 2);
        f.Weight = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Weight", Type = "number", Unit = "g" });
        f.Colour = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "Red", "Green" } });
        f.Other = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Other", Type = "category", Options = new() { "x", "y" } });
        f.Scale = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Cracking", Type = "scale", Options = new() { "1", "2", "3" } });
        f.Flag = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Resistant", Type = "boolean" });
        return f;
    }

    private static async Task<string?> SqlStateAsync(Func<Task> action)
    {
        try
        {
            await action();
            return null;
        }
        catch (PostgresException ex)
        {
            return ex.SqlState;
        }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg)
        {
            return pg.SqlState;
        }
    }

    private static Task<int> InsertDecision(AppDbContext db, string project, int population, string plant, string decision = "keep", string? note = null) =>
        db.Database.ExecuteSqlAsync($@"INSERT INTO selection_decisions (project_id, population_id, plant_id, decision, note)
            VALUES ({project}, {population}, {plant}, {decision}, {note})");

    private static Task<long> CountDecisions(AppDbContext db) =>
        db.Database.SqlQuery<long>($"SELECT count(*) AS \"Value\" FROM selection_decisions").SingleAsync();

    // ---- trait target CHECKs ----

    [PostgresFact]
    public async Task Target_checks_refuse_a_bad_weight_and_columns_on_the_wrong_type()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();

        Task Run(string name, string type, string set) => db.Database.ExecuteSqlRawAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, {set.Split('=')[0]}) VALUES ('p1', '{name}', '{type}', {set.Split('=')[1]})");

        Assert.Null(await SqlStateAsync(() => Run("ok", "number", "weight=5")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Run("w6", "number", "weight=6")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Run("w-1", "number", "weight=-1")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Run("tw", "text", "weight=1")));
        Assert.Null(await SqlStateAsync(() => Run("t0", "text", "weight=0")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Run("cb", "number", "cut_bool=true")));
        Assert.Null(await SqlStateAsync(() => Run("cb2", "boolean", "cut_bool=true")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Run("cmin", "category", "cut_min=1")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Run("cmax", "scale", "cut_max=1")));
        Assert.Null(await SqlStateAsync(() => Run("cmin2", "number", "cut_min=1")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, cut_min, cut_max) VALUES ('p1', 'mm', 'number', 5, 1)")));
        Assert.Null(await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, cut_min, cut_max) VALUES ('p1', 'mm2', 'number', 1, 5)")));
        // numeric(18,6) refuses a number that is too large.
        Assert.Equal(PostgresErrorCodes.NumericValueOutOfRange, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, cut_max) VALUES ('p1', 'big', 'number', 1000000000000)")));
    }

    [PostgresFact]
    public async Task Option_columns_are_refused_on_the_wrong_type_and_on_other_traits_options()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();
        var red = f.Colour.Options[0].Id;
        var otherOption = f.Other.Options[0].Id;
        var level = f.Scale.Options[1].Id;

        Task Update(int trait, string column, int? option) => db.Database.ExecuteSqlRawAsync(
            $"UPDATE trait_definitions SET {column} = {(option is null ? "NULL" : option.ToString())} WHERE id = {trait}");

        // The type rules.
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Update(f.Scale.Id, "desired_option_id", level)));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Update(f.Weight.Id, "cut_option_id", 1)));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => Update(f.Flag.Id, "cut_option_id", 1)));

        // The own-trait rule: another trait's option (same project) is refused by the database.
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => Update(f.Colour.Id, "desired_option_id", otherOption)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => Update(f.Colour.Id, "cut_option_id", otherOption)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => Update(f.Scale.Id, "cut_option_id", red)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => Update(f.Colour.Id, "desired_option_id", 999999)));

        // Own options are fine, and NULL needs no option.
        Assert.Null(await SqlStateAsync(() => Update(f.Colour.Id, "desired_option_id", red)));
        Assert.Null(await SqlStateAsync(() => Update(f.Colour.Id, "cut_option_id", red)));
        Assert.Null(await SqlStateAsync(() => Update(f.Scale.Id, "cut_option_id", level)));
        Assert.Null(await SqlStateAsync(() => Update(f.Colour.Id, "desired_option_id", null)));
    }

    [PostgresFact]
    public async Task An_option_that_is_a_target_cannot_be_deleted_alone_but_the_trait_can_go()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.Traits.SetTargetAsync(f.P, f.Colour.Id, new TraitTargetRequest { Weight = 2, DesiredOptionId = f.Colour.Options[0].Id, CutOptionId = f.Colour.Options[1].Id });
        await f.S.Traits.SetTargetAsync(f.P, f.Scale.Id, new TraitTargetRequest { Weight = 1, CutOptionId = f.Scale.Options[1].Id });
        await using var db = pg.NewContext();
        var services = new TestServices(db);
        var wanted = f.Colour.Options[0].Id;
        var limit = f.Colour.Options[1].Id;

        // The database refuses a raw delete ...
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM trait_options WHERE id = {wanted}")));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM trait_options WHERE id = {limit}")));
        // ... and the service answers 409 first, leaving the options and the target alone.
        await TestServices.Rejects(() => services.Traits.UpdateAsync(f.P, f.Colour.Id, new UpdateTraitRequest { Name = "Colour", Options = new() }), "invalid_input");
        await TestServices.Rejects(() => services.Traits.UpdateAsync(f.P, f.Scale.Id, new UpdateTraitRequest
        {
            Name = "Cracking", Options = new() { new() { Id = f.Scale.Options[0].Id, Label = "1" }, new() { Id = f.Scale.Options[2].Id, Label = "3" } },
        }), "option_in_use", 409);
        Assert.Equal(3, await db.TraitOptions.CountAsync(o => o.TraitId == f.Scale.Id));

        // Changing the target first frees the option.
        await services.Traits.SetTargetAsync(f.P, f.Scale.Id, new TraitTargetRequest { Weight = 1 });
        var updated = await services.Traits.UpdateAsync(f.P, f.Scale.Id, new UpdateTraitRequest
        {
            Name = "Cracking", Options = new() { new() { Id = f.Scale.Options[0].Id, Label = "1" }, new() { Id = f.Scale.Options[2].Id, Label = "3" } },
        });
        Assert.Equal(2, updated!.Options.Count);

        // Deleting the whole trait still works although its options are targets.
        var deleted = await services.Traits.DeleteAsync(f.P, f.Colour.Id, confirm: true);
        Assert.Equal(DeleteTraitStatus.Deleted, deleted.Status);
        Assert.Equal(0, await db.TraitOptions.CountAsync(o => o.TraitId == f.Colour.Id));
    }

    // ---- selection_decisions ----

    [PostgresFact]
    public async Task Decision_checks_and_the_unique_key()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();
        var plant = f.F1.Plants[0];

        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, plant.PlantId, "love")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, plant.PlantId, "KEEP")));
        // The column is varchar(500) (refuses first); the CHECK is a second line of defence.
        Assert.Equal(PostgresErrorCodes.StringDataRightTruncation, await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, plant.PlantId, "keep", new string('x', 501))));
        Assert.Null(await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, plant.PlantId, "keep", new string('x', 500))));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, plant.PlantId, "maybe")));
        Assert.Null(await SqlStateAsync(() => InsertDecision(db, f.P, f.F1.Plants[1].PopulationId, f.F1.Plants[1].PlantId, "discard")));
        Assert.Equal(2, await CountDecisions(db));
    }

    [PostgresFact]
    public async Task A_decision_must_name_a_plant_in_that_population_of_that_project()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.ProjectAsync("u2", "p2");
        var theirs = await f.S.FounderAsync("p2");
        await using var db = pg.NewContext();
        var plant = f.F1.Plants[0];

        // Right plant, wrong population (a founder population of the same project).
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertDecision(db, f.P, f.A.PopulationId, plant.PlantId)));
        // Another project's plant, with either project and either population.
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertDecision(db, f.P, theirs.PopulationId, theirs.PlantId)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertDecision(db, "p2", theirs.PopulationId, plant.PlantId)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertDecision(db, "p2", plant.PopulationId, theirs.PlantId)));
        // A population that does not exist, and a plant that does not exist.
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertDecision(db, f.P, 999999, plant.PlantId)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, "nope")));
        Assert.Equal(0, await CountDecisions(db));

        Assert.Null(await SqlStateAsync(() => InsertDecision(db, f.P, plant.PopulationId, plant.PlantId)));
        Assert.Null(await SqlStateAsync(() => InsertDecision(db, "p2", theirs.PopulationId, theirs.PlantId)));
    }

    [PostgresFact]
    public async Task Moving_a_plant_deletes_its_old_decisions_in_the_same_transaction()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var c = await f.S.FounderAsync(f.P);
        var d = await f.S.FounderAsync(f.P);
        var moving = f.F1.Plants[0];
        var staying = f.F1.Plants[1];
        await using (var seed = pg.NewContext())
        {
            await InsertDecision(seed, f.P, moving.PopulationId, moving.PlantId, "keep", "good");
            await InsertDecision(seed, f.P, staying.PopulationId, staying.PlantId, "discard");
            await InsertDecision(seed, f.P, c.PopulationId, c.PlantId, "maybe");
        }

        await using var db = pg.NewContext();
        var services = new TestServices(db);
        var result = await services.Plants.UpdateParentsAsync(f.P, moving.PlantId,
            new UpdateParentsRequest { MotherPlantId = c.PlantId, FatherPlantId = d.PlantId, Version = moving.Version, NewLineName = "Other" });

        Assert.NotEqual(moving.PopulationId, result!.Plant.PopulationId);
        var rows = await db.SelectionDecisions.AsNoTracking().OrderBy(r => r.PlantId).ToListAsync();
        Assert.Equal(2, rows.Count);
        Assert.DoesNotContain(rows, r => r.PlantId == moving.PlantId);
        Assert.Contains(rows, r => r.PlantId == staying.PlantId && r.PopulationId == staying.PopulationId);
        Assert.Contains(rows, r => r.PlantId == c.PlantId);
    }

    [PostgresFact]
    public async Task A_failed_move_keeps_the_decision_and_the_plant_where_it_was()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var c = await f.S.FounderAsync(f.P);
        var d = await f.S.FounderAsync(f.P);
        var moving = f.F1.Plants[0];
        await using (var seed = pg.NewContext()) await InsertDecision(seed, f.P, moving.PopulationId, moving.PlantId);

        // A stale version: the move is refused before anything is written.
        await using var db = pg.NewContext();
        var services = new TestServices(db);
        await TestServices.Rejects(() => services.Plants.UpdateParentsAsync(f.P, moving.PlantId,
            new UpdateParentsRequest { MotherPlantId = c.PlantId, FatherPlantId = d.PlantId, Version = moving.Version + 5, NewLineName = "Other" }), "version_conflict");

        await using var check = pg.NewContext();
        Assert.Equal(1, await CountDecisions(check));
        Assert.Equal(moving.PopulationId, (await new TestServices(check).Plants.GetPlantAsync(f.P, moving.PlantId))!.PopulationId);
    }

    [PostgresFact]
    public async Task The_database_refuses_to_move_a_plant_that_still_has_a_decision()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var c = await f.S.FounderAsync(f.P);
        var moving = f.F1.Plants[0];
        await using var db = pg.NewContext();
        await InsertDecision(db, f.P, moving.PopulationId, moving.PlantId);

        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"UPDATE project_items SET population_id = {c.PopulationId} WHERE plant_id = {moving.PlantId}")));
        Assert.Equal(1, await CountDecisions(db));
    }

    [PostgresFact]
    public async Task Deleting_a_plant_a_population_or_a_project_leaves_no_orphan_decisions()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.ProjectAsync("u2", "p2");
        var theirs = await f.S.FounderAsync("p2");
        var one = f.F1.Plants[0];
        var two = f.F1.Plants[1];
        await using var db = pg.NewContext();
        await InsertDecision(db, f.P, one.PopulationId, one.PlantId);
        await InsertDecision(db, f.P, two.PopulationId, two.PlantId);
        await InsertDecision(db, f.P, f.A.PopulationId, f.A.PlantId, "maybe");
        await InsertDecision(db, "p2", theirs.PopulationId, theirs.PlantId);
        var services = new TestServices(db);

        // Plant: only its decision goes.
        Assert.Equal(DeletePlantStatus.Deleted, (await services.Plants.DeleteAsync(f.P, one.PlantId, confirm: true)).Status);
        Assert.Equal(3, await CountDecisions(db));

        // Population (and its plants): the decisions of that population go, the others stay.
        await db.Database.ExecuteSqlAsync($"DELETE FROM populations WHERE id = {two.PopulationId}");
        Assert.Equal(2, await CountDecisions(db));
        Assert.Equal(0, await db.Database.SqlQuery<long>($@"SELECT count(*) AS ""Value"" FROM selection_decisions d
            WHERE NOT EXISTS (SELECT 1 FROM project_items i WHERE i.project_id = d.project_id AND i.plant_id = d.plant_id AND i.population_id = d.population_id)").SingleAsync());

        // Project: everything under it, and only that project's.
        await db.Database.ExecuteSqlAsync($"DELETE FROM projects WHERE project_id = {f.P}");
        var left = await db.SelectionDecisions.AsNoTracking().ToListAsync();
        Assert.Equal("p2", Assert.Single(left).ProjectId);
    }

    // ---- migration ----

    [PostgresFact]
    public async Task The_migration_keeps_existing_traits_at_weight_zero_and_reverses_cleanly()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        const string before = "20261201173934_DropLegacyTraitColumns";
        const string migration = "20261202152749_AddSelectionTargetsAndDecisions";

        await migrator.MigrateAsync(before);
        await db.Database.ExecuteSqlRawAsync("INSERT INTO projects (project_id, project_name, user_id, plant_type, start_date, last_update) VALUES ('p1','P','u1','Vegetable', now(), now())");
        await db.Database.ExecuteSqlRawAsync("INSERT INTO trait_definitions (project_id, name, type) VALUES ('p1','Weight','number'), ('p1','Notes','text')");

        await migrator.MigrateAsync(migration);
        var weights = await db.Database.SqlQuery<short>($"SELECT weight AS \"Value\" FROM trait_definitions").ToListAsync();
        Assert.Equal(new short[] { 0, 0 }, weights);
        Assert.Equal(0L, await db.Database.SqlQuery<long>($"SELECT count(*) AS \"Value\" FROM trait_definitions WHERE desired_option_id IS NOT NULL OR cut_option_id IS NOT NULL OR cut_min IS NOT NULL OR cut_max IS NOT NULL OR cut_bool IS NOT NULL OR targets_updated_at IS NOT NULL").SingleAsync());
        Assert.False(db.Database.HasPendingModelChanges());

        // Down removes the table, the columns, the keys and the hand-written constraints; the traits stay.
        await migrator.MigrateAsync(before);
        Assert.Equal(2L, await db.Database.SqlQuery<long>($"SELECT count(*) AS \"Value\" FROM trait_definitions").SingleAsync());
        Assert.Equal(0L, await db.Database.SqlQuery<long>($@"SELECT count(*) AS ""Value"" FROM information_schema.tables WHERE table_name = 'selection_decisions'").SingleAsync());
        Assert.Equal(0L, await db.Database.SqlQuery<long>($@"SELECT count(*) AS ""Value"" FROM information_schema.table_constraints
            WHERE constraint_name IN ('AK_project_items_project_id_plant_id_population_id', 'AK_populations_project_id_id',
            'FK_trait_definitions_trait_options_id_desired_option_id', 'FK_trait_definitions_trait_options_id_cut_option_id')").SingleAsync());
        Assert.Equal(0L, await db.Database.SqlQuery<long>($@"SELECT count(*) AS ""Value"" FROM information_schema.columns
            WHERE table_name = 'trait_definitions' AND column_name IN ('weight','desired_option_id','cut_min','cut_max','cut_option_id','cut_bool','targets_updated_at')").SingleAsync());

        // And up again.
        await migrator.MigrateAsync();
        Assert.Equal(2L, await db.Database.SqlQuery<long>($"SELECT count(*) AS \"Value\" FROM trait_definitions WHERE weight = 0").SingleAsync());
    }
}
