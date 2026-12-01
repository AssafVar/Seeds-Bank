using Microsoft.EntityFrameworkCore;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// Traits and observations against a real Postgres: the CHECKs, the composite
// foreign keys, the cascades and the query counts. (The data migration is in
// TraitMigrationTests.)
public class TraitsPostgresTests
{
    private sealed class Fixture
    {
        public PostgresTestDb Pg = null!;
        public TestServices S = null!;
        public string P = "p1";
        public PlantDto Plant = null!;
        public TraitDto Weight = null!;
        public TraitDto Colour = null!;
    }

    private static async Task<Fixture> NewAsync(PostgresTestDb pg)
    {
        var f = new Fixture { Pg = pg, S = new TestServices(pg.NewContext()) };
        await f.S.ProjectAsync("u1", f.P);
        f.Plant = await f.S.FounderAsync(f.P);
        f.Weight = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Weight", Type = "number", Unit = "g" });
        f.Colour = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Colour", Type = "category", Options = new() { "Red", "Green" } });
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

    private static Task<int> InsertObservation(AppDbContext db, string project, string plant, int trait, decimal? number, string? text, bool? flag, int? option) =>
        db.Database.ExecuteSqlAsync($@"INSERT INTO plant_observations (project_id, plant_id, trait_id, numeric_value, text_value, bool_value, option_id, observed_on, source, confirmed)
            VALUES ({project}, {plant}, {trait}, {number}, {text}, {flag}, {option}, DATE '2026-01-01', 'typed', true)");

    // ---- CHECK constraints ----

    [PostgresFact]
    public async Task The_one_value_check_refuses_no_value_and_two_values()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();

        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, f.Weight.Id, null, null, null, null)));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, f.Weight.Id, 1m, "x", null, null)));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, f.Colour.Id, null, null, true, f.Colour.Options[0].Id)));
        Assert.Null(await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, f.Weight.Id, 1m, null, null, null)));
        Assert.Null(await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, f.Colour.Id, null, null, null, f.Colour.Options[0].Id)));
        Assert.Equal(2, await db.PlantObservations.CountAsync());
    }

    [PostgresFact]
    public async Task Checks_refuse_a_bad_source_a_long_text_and_a_bad_trait_shape()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();
        var plant = f.Plant.PlantId;
        var trait = f.Weight.Id;

        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO plant_observations (project_id, plant_id, trait_id, numeric_value, observed_on, source) VALUES ({f.P}, {plant}, {trait}, 1, DATE '2026-01-01', 'robot')")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => InsertObservation(db, f.P, plant, trait, null, new string('x', 501), null, null)));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, unit) VALUES ({f.P}, 'a', 'text', 'g')")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, min_value, max_value) VALUES ({f.P}, 'b', 'number', 5, 1)")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, direction) VALUES ({f.P}, 'c', 'category', 'higher')")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type) VALUES ({f.P}, 'd', 'integer')")));
        Assert.Equal(PostgresErrorCodes.CheckViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type, direction) VALUES ({f.P}, 'e', 'number', 'sideways')")));
    }

    [PostgresFact]
    public async Task Trait_names_and_option_labels_are_unique_ignoring_case()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var db = pg.NewContext();

        Assert.Equal(PostgresErrorCodes.UniqueViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_definitions (project_id, name, type) VALUES ({f.P}, 'WEIGHT', 'text')")));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync(
            $"INSERT INTO trait_options (trait_id, label, position) VALUES ({f.Colour.Id}, 'red', 9)")));
    }

    // ---- composite foreign keys ----

    [PostgresFact]
    public async Task An_observation_cannot_tie_a_plant_and_a_trait_of_different_projects()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.ProjectAsync("u2", "p2");
        var theirPlant = await f.S.FounderAsync("p2");
        var theirTrait = await f.S.Traits.CreateAsync("p2", new CreateTraitRequest { Name = "Theirs", Type = "number" });
        await using var db = pg.NewContext();

        // Project p1 with p2's plant, p1 with p2's trait, p2 with p1's plant and trait: all refused by the database.
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertObservation(db, "p1", theirPlant.PlantId, f.Weight.Id, 1m, null, null, null)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertObservation(db, "p1", f.Plant.PlantId, theirTrait.Id, 1m, null, null, null)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertObservation(db, "p2", f.Plant.PlantId, theirTrait.Id, 1m, null, null, null)));
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertObservation(db, "p2", theirPlant.PlantId, f.Weight.Id, 1m, null, null, null)));
        Assert.Null(await SqlStateAsync(() => InsertObservation(db, "p2", theirPlant.PlantId, theirTrait.Id, 1m, null, null, null)));
        Assert.Equal(1, await db.PlantObservations.CountAsync());
    }

    [PostgresFact]
    public async Task An_option_must_belong_to_the_observations_own_trait()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var other = await f.S.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "Other", Type = "category", Options = new() { "x" } });
        await using var db = pg.NewContext();

        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, f.Colour.Id, null, null, null, other.Options[0].Id)));
        Assert.Null(await SqlStateAsync(() => InsertObservation(db, f.P, f.Plant.PlantId, other.Id, null, null, null, other.Options[0].Id)));
    }

    // ---- cascades and NO ACTION ----

    [PostgresFact]
    public async Task Deleting_a_plant_a_trait_or_a_project_cascades_to_the_observations()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        var second = await f.S.FounderAsync(f.P);
        await f.S.Observations.CreateAsync(f.P, f.Plant.PlantId, new CreateObservationsRequest { Items = new()
        {
            new ObservationInput { TraitId = f.Weight.Id, Value = Obs.J("1") },
            new ObservationInput { TraitId = f.Colour.Id, OptionId = f.Colour.Options[0].Id },
        } });
        await f.S.Observations.CreateAsync(f.P, second.PlantId, new CreateObservationsRequest { Items = new()
        {
            new ObservationInput { TraitId = f.Weight.Id, Value = Obs.J("2") },
            new ObservationInput { TraitId = f.Colour.Id, OptionId = f.Colour.Options[1].Id },
        } });
        await using var db = pg.NewContext();
        var services = new TestServices(db);

        // Plant: its observations go, the other plant's stay.
        Assert.Equal(DeletePlantStatus.Deleted, (await services.Plants.DeleteAsync(f.P, f.Plant.PlantId, confirm: true)).Status);
        Assert.Equal(2, await db.PlantObservations.CountAsync());
        Assert.All(await db.PlantObservations.ToListAsync(), o => Assert.Equal(second.PlantId, o.PlantId));

        // Trait with observations that use its options: deleting it (options and observations cascade) works.
        var deleted = await services.Traits.DeleteAsync(f.P, f.Colour.Id, confirm: true);
        Assert.Equal((DeleteTraitStatus.Deleted, 1), (deleted.Status, deleted.ObservationCount));
        Assert.Equal(1, await db.PlantObservations.CountAsync());
        Assert.Equal(0, await db.TraitOptions.CountAsync());

        // Project: everything under it.
        await db.Database.ExecuteSqlAsync($"DELETE FROM projects WHERE project_id = {f.P}");
        Assert.Equal((0, 0, 0, 0), (await db.PlantObservations.CountAsync(), await db.TraitDefinitions.CountAsync(), await db.TraitOptions.CountAsync(), await db.ProjectItems.CountAsync()));
    }

    [PostgresFact]
    public async Task An_option_an_observation_uses_cannot_be_deleted_alone()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.Observations.CreateAsync(f.P, f.Plant.PlantId, new CreateObservationsRequest { Items = new()
        {
            new ObservationInput { TraitId = f.Colour.Id, OptionId = f.Colour.Options[1].Id },
        } });
        await using var db = pg.NewContext();
        var used = f.Colour.Options[1].Id;
        var unused = f.Colour.Options[0].Id;

        // The database refuses a raw delete ...
        Assert.Equal(PostgresErrorCodes.ForeignKeyViolation, await SqlStateAsync(() => db.Database.ExecuteSqlAsync($"DELETE FROM trait_options WHERE id = {used}")));
        // ... and the service gives the 409 before it gets that far.
        var services = new TestServices(db);
        var ex = await TestServices.Rejects(() => services.Traits.UpdateAsync(f.P, f.Colour.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = unused, Label = "Red" } },
        }), PedigreeCodes.OptionInUse, 409);
        Assert.Equal("options", ex.Field);

        // An unused option goes fine.
        var updated = await services.Traits.UpdateAsync(f.P, f.Colour.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = used, Label = "Green" } },
        });
        Assert.Equal(new[] { "Green" }, updated!.Options.Select(o => o.Label));
    }

    [PostgresFact]
    public async Task Option_labels_can_be_swapped_in_one_update_on_postgres()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await f.S.Observations.CreateAsync(f.P, f.Plant.PlantId, new CreateObservationsRequest { Items = new()
        {
            new ObservationInput { TraitId = f.Colour.Id, OptionId = f.Colour.Options[0].Id },
        } });
        await using var db = pg.NewContext();
        var services = new TestServices(db);

        var updated = await services.Traits.UpdateAsync(f.P, f.Colour.Id, new UpdateTraitRequest
        {
            Name = "Colour", Options = new() { new() { Id = f.Colour.Options[0].Id, Label = "Green" }, new() { Id = f.Colour.Options[1].Id, Label = "Red" } },
        });

        Assert.Equal(new[] { "Green", "Red" }, updated!.Options.Select(o => o.Label));
        Assert.Equal(new[] { f.Colour.Options[0].Id, f.Colour.Options[1].Id }, updated.Options.Select(o => o.Id));
        // The observation still points at the same option, now spelled Green.
        var page = await services.Observations.GetObservationsAsync(f.P, f.Plant.PlantId, null, 1, 25);
        Assert.Equal("Green", page!.Items.Single().OptionLabel);
    }

    // ---- concurrency ----

    [PostgresFact]
    public async Task Parallel_creates_of_one_trait_name_give_one_201_and_conflicts_for_the_rest()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        f.S.Db.Dispose();

        var outcomes = await Task.WhenAll(Enumerable.Range(0, 6).Select(async i =>
        {
            await using var db = pg.NewContext();
            var s = new TestServices(db);
            try
            {
                await s.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = i % 2 == 0 ? "Sweetness" : "SWEETNESS", Type = "text" });
                return (PedigreeException?)null;
            }
            catch (PedigreeException ex)
            {
                return ex;
            }
        }));

        Assert.Equal(1, outcomes.Count(o => o is null));
        Assert.All(outcomes.Where(o => o is not null), o => Assert.Equal((409, PedigreeCodes.NameTaken), (o!.StatusCode, o.Code)));
        await using var check = pg.NewContext();
        Assert.Equal(1, await check.TraitDefinitions.CountAsync(t => t.Name == "sweetness"));
    }

    // ---- latest values: translation, correctness, command count ----

    private const int PlantCount = 520;

    [PostgresFact]
    public async Task The_plant_list_loads_latest_values_in_a_fixed_number_of_commands()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        var f = await NewAsync(pg);
        await using var setup = pg.NewContext();
        var s = new TestServices(setup);
        await s.Plants.CreateAsync(f.P, new CreatePlantsRequest { Count = 500 });
        await s.Plants.CreateAsync(f.P, new CreatePlantsRequest { Count = 19 });   // + the founder from NewAsync = 520

        // 15 traits with values (8 numbers, 4 categories of 3 options, 3 text) plus the fixture's Colour, and one archived.
        var numbers = new List<TraitDto>();
        var categories = new List<TraitDto>();
        var texts = new List<TraitDto>();
        for (var i = 0; i < 8; i++) numbers.Add(await s.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = $"n{i}", Type = "number" }));
        for (var i = 0; i < 4; i++) categories.Add(await s.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = $"c{i}", Type = "category", Options = new() { "a", "b", "c" } }));
        for (var i = 0; i < 3; i++) texts.Add(await s.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = $"t{i}", Type = "text" }));
        var archived = await s.Traits.CreateAsync(f.P, new CreateTraitRequest { Name = "gone", Type = "number" });

        // Four observations per plant and trait. The newest day wins; on the same day (and the
        // same created_at) the highest id wins, so the last insert of the two on day 3 is the latest.
        async Task Rows(string day, string number, string text, int optionPosition)
        {
            var numberIds = string.Join(",", numbers.Select(t => t.Id));
            var textIds = string.Join(",", texts.Select(t => t.Id));
            // Ids come from the database here (no user text is spliced in).
            await setup.Database.ExecuteSqlRawAsync($@"
                INSERT INTO plant_observations (project_id, plant_id, trait_id, numeric_value, observed_on, source, created_at)
                SELECT i.project_id, i.plant_id, t.id, {number}, DATE '{day}', 'typed', TIMESTAMP '2026-02-01 00:00:00'
                FROM project_items i CROSS JOIN trait_definitions t WHERE i.project_id = 'p1' AND t.id IN ({numberIds}) OR (i.project_id = 'p1' AND t.id = {archived.Id}) ORDER BY i.plant_id, t.id;
                INSERT INTO plant_observations (project_id, plant_id, trait_id, text_value, observed_on, source, created_at)
                SELECT i.project_id, i.plant_id, t.id, '{text}', DATE '{day}', 'typed', TIMESTAMP '2026-02-01 00:00:00'
                FROM project_items i CROSS JOIN trait_definitions t WHERE i.project_id = 'p1' AND t.id IN ({textIds}) ORDER BY i.plant_id, t.id;
                INSERT INTO plant_observations (project_id, plant_id, trait_id, option_id, observed_on, source, created_at)
                SELECT i.project_id, i.plant_id, t.id, o.id, DATE '{day}', 'typed', TIMESTAMP '2026-02-01 00:00:00'
                FROM project_items i JOIN trait_definitions t ON t.project_id = i.project_id AND t.type = 'category'
                JOIN trait_options o ON o.trait_id = t.id AND o.position = {optionPosition} WHERE i.project_id = 'p1' ORDER BY i.plant_id, t.id;");
        }
        await Rows("2026-01-01", "10", "old", 1);
        await s.Traits.UpdateAsync(f.P, archived.Id, new UpdateTraitRequest { Name = "gone", Archived = true });
        await Rows("2026-01-03", "30", "tie-first", 2);
        await Rows("2026-01-03", "40", "tie-second", 3);   // same day, same created_at, higher ids: the latest
        await Rows("2026-01-02", "99", "stale", 1);        // inserted last, but an older day

        async Task<(int Commands, PagedResultDto<PlantDto> Page)> PageAsync(int pageSize)
        {
            var counter = new CommandCounter();
            await using var db = new AppDbContext(new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(pg.ConnectionString).AddInterceptors(counter).Options);
            var page = await new TestServices(db).Plants.GetPlantsAsync(f.P, new PlantListQuery { PageSize = pageSize });
            return (counter.Count, page);
        }

        var (small, smallPage) = await PageAsync(25);
        var (large, largePage) = await PageAsync(100);

        Assert.Equal(PlantCount, smallPage.TotalCount);
        Assert.Equal(25, smallPage.Items.Count);
        Assert.Equal(100, largePage.Items.Count);
        Assert.Equal(small, large);
        Assert.True(large <= 8, $"The plant list sent {large} commands; the plan allows 8.");

        foreach (var plant in largePage.Items)
        {
            Assert.Equal(16, plant.Traits.Count);   // 15 + Colour; the archived trait is left out
            Assert.DoesNotContain(plant.Traits, t => t.TraitId == archived.Id);
            Assert.All(plant.Traits.Where(t => numbers.Any(n => n.Id == t.TraitId)), t => Assert.Equal(40m, t.Value));
            Assert.All(plant.Traits.Where(t => texts.Any(n => n.Id == t.TraitId)), t => Assert.Equal("tie-second", t.Value));
            Assert.Equal("Green", plant.Traits.Single(t => t.TraitId == f.Colour.Id).OptionLabel);   // two options: the third row never matched
            Assert.All(plant.Traits.Where(t => categories.Any(n => n.Id == t.TraitId)), t =>
            {
                Assert.Equal("c", t.OptionLabel);
                Assert.Null(t.Value);
            });
            Assert.All(plant.Traits, t => Assert.Equal(new DateOnly(2026, 1, 3), t.ObservedOn));
        }

        // The single plant read has the same values.
        await using var read = pg.NewContext();
        var one = await new TestServices(read).Plants.GetPlantAsync(f.P, largePage.Items[0].PlantId);
        Assert.Equal(largePage.Items[0].Traits.Select(t => (t.TraitId, t.ObservationId)), one!.Traits.Select(t => (t.TraitId, t.ObservationId)));
    }
}
