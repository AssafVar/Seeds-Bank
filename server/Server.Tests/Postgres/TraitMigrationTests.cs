using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// The data half of the AddTraitsAndObservations migration: the four legacy
// plant columns become trait definitions and observations. The tests stop at
// that migration on purpose (the legacy columns are dropped by the next one),
// and one test walks the whole chain through the drop. Needs Postgres.
public class TraitMigrationTests
{
    private const string Before = "20261130200745_AddUserSecurityStamp";
    private const string Migration = "20261201152958_AddTraitsAndObservations";
    private const string Drop = "20261201173934_DropLegacyTraitColumns";

    private sealed record Seed(string Plant, string? FruitColor, string? FruitWeight, string? SeedColor, string? SeedWeight, DateTime CreatedAt);

    private static async Task InsertAsync(AppDbContext db, string project, int population, Seed s) =>
        await db.Database.ExecuteSqlAsync($@"INSERT INTO project_items (plant_id, project_id, tag, population_id, fruit_color, fruit_weight, seed_color, seed_weight, created_at)
            VALUES ({s.Plant}, {project}, {s.Plant}, {population}, {s.FruitColor}, {s.FruitWeight}, {s.SeedColor}, {s.SeedWeight}, {s.CreatedAt.ToString("yyyy-MM-dd HH:mm:ss")}::timestamp)");

    // The pre-migration schema has no trait tables, so the plant service (which
    // reads them for the line's stability) cannot run here: rows go in directly.
    private static async Task<int> PopulationOfAsync(AppDbContext db, TestServices s, string project)
    {
        await s.ProjectAsync("u1", project);
        var founders = await db.Lines.SingleAsync(l => l.ProjectId == project && l.IsFounders);
        var population = new Population { ProjectId = project, LineId = founders.Id, Kind = 'P', Generation = 0 };
        db.ProjectItems.Add(new ProjectItem { PlantId = "base-" + project, ProjectId = project, Tag = "base-" + project, Population = population });
        await db.SaveChangesAsync();
        return population.Id;
    }

    private static readonly DateTime Day1 = new(2026, 3, 1, 10, 0, 0);
    private static string Long(int n) => new('x', n);

    // Seeds five projects at the schema before the migration and returns the legacy columns as they were.
    private static async Task<string> SeedAsync(AppDbContext db)
    {
        var s = new TestServices(db);
        await LaterMigrationColumns.AddColumnAsync(db);   // the model writes a column this old schema lacks

        var a = await PopulationOfAsync(db, s, "A");
        var rowsA = new[]
        {
            new Seed("a1", "Red", "12.5", "Brown", "0.8", Day1),
            new Seed("a2", "red", "12,5", "black", "1e999", Day1.AddDays(1)),
            new Seed("a3", "RED", "about 12", "Brown", "-5", Day1.AddDays(2)),
            new Seed("a4", " Green ", "  ", "---", "'; DROP TABLE users; --", Day1.AddDays(3)),
            new Seed("a5", "---", "---", "", Long(600), Day1.AddDays(4)),
            new Seed("a6", "", "7", "   ", "O'Brien \"quoted\"", Day1.AddDays(5)),
            new Seed("a7", null, null, null, null, Day1.AddDays(6)),
            new Seed("a8", "Yellow", "1234567890123", "Black", "99.123456", Day1.AddDays(7)),
            new Seed("a9", null, null, null, "99.1234567", Day1.AddDays(8)),
        };
        foreach (var r in rowsA) await InsertAsync(db, "A", a, r);

        var b = await PopulationOfAsync(db, s, "B");   // B: only the empty base plant, plus blanks
        await InsertAsync(db, "B", b, new Seed("b1", "", "---", "  ", "\t", Day1));
        await InsertAsync(db, "B", b, new Seed("b2", "---", "   ", null, "---", Day1));

        var c = await PopulationOfAsync(db, s, "C");
        for (var i = 0; i < 31; i++) await InsertAsync(db, "C", c, new Seed($"c{i}", $"Colour {i}", null, i == 0 ? Long(101) : "Tan", null, Day1.AddDays(i)));

        var d = await PopulationOfAsync(db, s, "D");
        await InsertAsync(db, "D", d, new Seed("d1", null, "10", null, "2", Day1));
        await InsertAsync(db, "D", d, new Seed("d2", null, "11,25", null, "3.5", Day1));

        var e = await PopulationOfAsync(db, s, "E");
        await InsertAsync(db, "E", e, new Seed("e1", "Blue", null, null, null, Day1));
        await InsertAsync(db, "E", e, new Seed("e2", "red", null, null, null, Day1.AddDays(1)));

        await LaterMigrationColumns.RemoveColumnAsync(db);
        return await LegacySnapshotAsync(db);
    }

    private static async Task<string> LegacySnapshotAsync(AppDbContext db) =>
        string.Join("\n", await db.Database.SqlQueryRaw<string>(
            "SELECT concat_ws('|', plant_id, project_id, coalesce(fruit_color::text,'<null>'), coalesce(fruit_weight::text,'<null>'), coalesce(seed_color::text,'<null>'), coalesce(seed_weight::text,'<null>'), created_at::text) AS \"Value\" FROM project_items ORDER BY plant_id")
            .ToListAsync());

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    [PostgresFact]
    public async Task Legacy_columns_become_traits_and_observations_scoped_by_project()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);
        var legacyBefore = await SeedAsync(db);

        await migrator.MigrateAsync(Migration);
        await AssertMigratedAsync(db, legacyBefore);

        // Down then up again lands in the same place; the legacy columns are never touched.
        await migrator.MigrateAsync(Before);
        Assert.Equal(legacyBefore, await LegacySnapshotAsync(db));
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name IN ('trait_definitions','trait_options','plant_observations')")).Single());
        await migrator.MigrateAsync(Migration);
        await AssertMigratedAsync(db, legacyBefore);
    }

    // The reads below go through the current model, which also selects the AI columns of a later migration; they are
    // added by hand for the reads and removed again so the schema is exactly this migration's.
    private static async Task AssertMigratedAsync(AppDbContext db, string legacyBefore)
    {
        await LaterMigrationColumns.AddColumnAsync(db);
        try
        {
            await AssertMigratedCoreAsync(db, legacyBefore);
        }
        finally
        {
            await LaterMigrationColumns.RemoveColumnAsync(db);
        }
    }

    private static async Task AssertMigratedCoreAsync(AppDbContext db, string legacyBefore)
    {
        Assert.Equal(legacyBefore, await LegacySnapshotAsync(db));

        // Only the columns that exist at the step 2 migration: the database may be
        // before the selection-targets migration, which adds more trait columns.
        var traits = await db.TraitDefinitions.AsNoTracking()
            .Select(t => new TraitDefinition
            {
                Id = t.Id, ProjectId = t.ProjectId, Name = t.Name, Type = t.Type, Unit = t.Unit, Direction = t.Direction,
                DisplayOrder = t.DisplayOrder, IsArchived = t.IsArchived,
            })
            .ToListAsync();
        var options = await db.TraitOptions.AsNoTracking().ToListAsync();
        foreach (var trait in traits) trait.Options = options.Where(o => o.TraitId == trait.Id).ToList();
        string Names(string project) => string.Join(",", traits.Where(t => t.ProjectId == project).OrderBy(t => t.DisplayOrder).Select(t => $"{t.Name}:{t.Type}:{t.Unit}"));

        // A: both colours are categories; weights split into numbers and verbatim text.
        Assert.Equal("Fruit colour:category:,Fruit weight:number:g,Fruit weight (text):text:,Seed colour:category:,Seed weight:number:mg,Seed weight (text):text:", Names("A"));
        Assert.Equal("", Names("B"));
        Assert.Equal("Fruit colour:text:,Seed colour:text:", Names("C"));
        Assert.Equal("Fruit weight:number:g,Seed weight:number:mg", Names("D"));
        Assert.Equal("Fruit colour:category:", Names("E"));
        Assert.All(traits, t => Assert.False(t.IsArchived));
        Assert.All(traits, t => Assert.Null(t.Direction));

        // Options: distinct values, first spelling, in first-appearance order, per project.
        List<string> Opts(string project, string name) =>
            traits.Single(t => t.ProjectId == project && t.Name == name).Options.OrderBy(o => o.Position).Select(o => $"{o.Position}={o.Label}").ToList();
        Assert.Equal(new[] { "1=Red", "2=Green", "3=Yellow" }, Opts("A", "Fruit colour"));
        Assert.Equal(new[] { "1=Brown", "2=black" }, Opts("A", "Seed colour"));
        Assert.Equal(new[] { "1=Blue", "2=red" }, Opts("E", "Fruit colour"));
        Assert.Empty(traits.Single(t => t.ProjectId == "C" && t.Name == "Fruit colour").Options);

        // Every non-empty legacy value is exactly one observation of its field, in its own project.
        var expected = await Query<FieldCount>(db, @"
            SELECT project_id AS ""Project"", field AS ""Field"", count(*) AS ""Count"" FROM (
              SELECT project_id, 'fruit_color' AS field, fruit_color::text AS v FROM project_items
              UNION ALL SELECT project_id, 'fruit_weight', fruit_weight::text FROM project_items
              UNION ALL SELECT project_id, 'seed_color', seed_color::text FROM project_items
              UNION ALL SELECT project_id, 'seed_weight', seed_weight::text FROM project_items) x
            WHERE v IS NOT NULL AND btrim(v, E' \t\r\n') <> '' AND btrim(v, E' \t\r\n') <> '---'
            GROUP BY project_id, field ORDER BY 1, 2");
        var actual = await Query<FieldCount>(db, @"
            SELECT o.project_id AS ""Project"",
                   CASE WHEN t.name LIKE 'Fruit colour%' THEN 'fruit_color' WHEN t.name LIKE 'Fruit weight%' THEN 'fruit_weight'
                        WHEN t.name LIKE 'Seed colour%' THEN 'seed_color' ELSE 'seed_weight' END AS ""Field"", count(*) AS ""Count""
            FROM plant_observations o JOIN trait_definitions t ON t.id = o.trait_id
            GROUP BY 1, 2 ORDER BY 1, 2");
        Assert.Equal(expected.Select(x => x.ToString()), actual.Select(x => x.ToString()));
        Assert.Equal(0, await db.PlantObservations.CountAsync(o => o.ProjectId == "B"));

        // Dates, source, confirmation, the one-value rule.
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM plant_observations o JOIN project_items i ON i.plant_id = o.plant_id WHERE o.observed_on <> i.created_at::date OR o.created_at <> i.created_at OR o.project_id <> i.project_id OR o.source <> 'typed' OR NOT o.confirmed OR o.note IS NOT NULL")).Single());
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM plant_observations WHERE num_nonnulls(numeric_value, text_value, bool_value, option_id) <> 1")).Single());

        // Values.
        // Only the columns that exist at this step (client_id comes with a later migration).
        var obs = await db.PlantObservations.AsNoTracking().Where(o => o.ProjectId == "A")
            .Select(o => new PlantObservation { PlantId = o.PlantId, TraitId = o.TraitId, NumericValue = o.NumericValue, TextValue = o.TextValue, OptionId = o.OptionId })
            .ToListAsync();
        var byTrait = traits.Where(t => t.ProjectId == "A").ToDictionary(t => t.Name, t => t.Id);
        List<string> Values(string trait) => obs.Where(o => o.TraitId == byTrait[trait]).OrderBy(o => o.PlantId)
            .Select(o => $"{o.PlantId}={o.NumericValue?.ToString("0.######", System.Globalization.CultureInfo.InvariantCulture) ?? o.TextValue ?? o.OptionId?.ToString()}").ToList();
        var fruitColour = traits.Single(t => t.ProjectId == "A" && t.Name == "Fruit colour");
        string Opt(string label) => fruitColour.Options.Single(o => o.Label == label).Id.ToString();
        Assert.Equal(new[] { $"a1={Opt("Red")}", $"a2={Opt("Red")}", $"a3={Opt("Red")}", $"a4={Opt("Green")}", $"a8={Opt("Yellow")}" }, Values("Fruit colour"));
        Assert.Equal(new[] { "a1=12.5", "a2=12.5", "a6=7" }, Values("Fruit weight"));
        Assert.Equal(new[] { "a3=about 12", "a8=1234567890123" }, Values("Fruit weight (text)"));
        Assert.Equal(new[] { "a1=0.8", "a8=99.123456" }, Values("Seed weight"));
        Assert.Equal(new[] { "a2=1e999", "a3=-5", "a4='; DROP TABLE users; --", "a5=" + Long(500), "a6=O'Brien \"quoted\"", "a9=99.1234567" }, Values("Seed weight (text)"));

        // Case variants and other projects: E's "red" is E's own option, not A's.
        var eTraitId = traits.Single(t => t.ProjectId == "E").Id;
        Assert.Equal(2, await db.TraitOptions.CountAsync(o => o.TraitId == eTraitId));
        Assert.Equal(1L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name = 'users'")).Single());   // the hostile string did not run
    }

    private static async Task<bool> HasLegacyColumnsAsync(AppDbContext db) =>
        (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'project_items' AND column_name IN ('fruit_color','fruit_weight','seed_color','seed_weight')")).Single() == 4;

    private static async Task<string> ObservationSnapshotAsync(AppDbContext db) =>
        string.Join("\n", await Query<string>(db,
            "SELECT concat_ws('|', o.id, o.project_id, o.plant_id, t.name, t.type, coalesce(o.numeric_value::text,'-'), coalesce(o.text_value,'-'), coalesce(opt.label,'-'), o.observed_on::text) AS \"Value\" " +
            "FROM plant_observations o JOIN trait_definitions t ON t.id = o.trait_id LEFT JOIN trait_options opt ON opt.id = o.option_id ORDER BY o.id"));

    [PostgresFact]
    public async Task The_full_chain_through_DropLegacyTraitColumns_keeps_the_migrated_observations()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);
        var legacyBefore = await SeedAsync(db);
        await migrator.MigrateAsync(Migration);
        await AssertMigratedAsync(db, legacyBefore);
        var observations = await ObservationSnapshotAsync(db);
        var plants = await Query<string>(db, "SELECT concat_ws('|', plant_id, project_id, tag, population_id::text) AS \"Value\" FROM project_items ORDER BY plant_id");
        Assert.NotEmpty(observations);
        Assert.True(await HasLegacyColumnsAsync(db));

        await migrator.MigrateAsync();

        Assert.Contains(Drop, await db.Database.GetAppliedMigrationsAsync());
        Assert.Empty(await db.Database.GetPendingMigrationsAsync());
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'project_items' AND column_name IN ('fruit_color','fruit_weight','seed_color','seed_weight')")).Single());
        Assert.Equal(observations, await ObservationSnapshotAsync(db));
        Assert.Equal(plants, await Query<string>(db, "SELECT concat_ws('|', plant_id, project_id, tag, population_id::text) AS \"Value\" FROM project_items ORDER BY plant_id"));
        Assert.False(db.Database.HasPendingModelChanges());

        // Down re-adds the four columns, nullable and empty; the data stays in observations.
        await migrator.MigrateAsync(Migration);
        Assert.True(await HasLegacyColumnsAsync(db));
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM project_items WHERE fruit_color IS NOT NULL OR fruit_weight IS NOT NULL OR seed_color IS NOT NULL OR seed_weight IS NOT NULL")).Single());
        Assert.Equal(4L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'project_items' AND column_name IN ('fruit_color','fruit_weight','seed_color','seed_weight') AND is_nullable = 'YES'")).Single());
        Assert.Equal(observations, await ObservationSnapshotAsync(db));

        await migrator.MigrateAsync();
        Assert.Equal(observations, await ObservationSnapshotAsync(db));
    }

    private sealed class FieldCount
    {
        public string Project { get; set; } = null!;
        public string Field { get; set; } = null!;
        public long Count { get; set; }
        public override string ToString() => $"{Project}/{Field}/{Count}";
    }
}
