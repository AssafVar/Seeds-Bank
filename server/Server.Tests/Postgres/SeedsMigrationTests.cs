using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// AddPollinationsAndSeedLots: two new tables, nothing existing touched. The
// hand-written constraints (the project_items alternate key, the foreign keys
// to it and the (id, option_id) trait keys) are not in the EF model, so the
// migration must leave them exactly where they are, going up and going down.
// Needs Postgres.
public class SeedsMigrationTests
{
    private const string Before = "20261202152749_AddSelectionTargetsAndDecisions";
    private const string Migration = "20261204170732_AddPollinationsAndSeedLots";

    private static readonly string[] HandWritten =
    {
        "AK_project_items_project_id_plant_id_population_id",
        "FK_selection_decisions_project_items_project_id_plant_id_population_id",
        "FK_trait_definitions_trait_options_id_desired_option_id",
        "FK_trait_definitions_trait_options_id_cut_option_id",
    };

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    private static async Task<string> ConstraintsAsync(AppDbContext db) =>
        string.Join("\n", await Query<string>(db,
            "SELECT conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid) AS \"Value\" FROM pg_constraint " +
            "WHERE conrelid::regclass::text IN ('project_items','selection_decisions','trait_definitions','trait_options','plant_observations') ORDER BY 1"));

    private static async Task<string> DataAsync(AppDbContext db) =>
        string.Join("\n", await Query<string>(db,
            "SELECT i.plant_id || '|' || i.tag || '|' || i.population_id || '|' || coalesce(d.decision, '-') AS \"Value\" " +
            "FROM project_items i LEFT JOIN selection_decisions d ON d.plant_id = i.plant_id ORDER BY i.plant_id"));

    private static async Task<long> TablesAsync(AppDbContext db) =>
        (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name IN ('pollinations','seed_lots')")).Single();

    [PostgresFact]
    public async Task Up_and_down_keep_the_hand_written_constraints_and_every_row()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);

        var s = new TestServices(db);
        await LaterMigrationColumns.AddColumnAsync(db);   // the model writes a column this old schema lacks
        await s.ProjectAsync("u1", "p1");
        var a = await s.FounderAsync("p1");
        var b = await s.FounderAsync("p1");
        var f1 = await s.CrossAsync("p1", a, b, "Roma", count: 3);
        await s.Selection.SetDecisionAsync("p1", f1.Plants[0].PopulationId, f1.Plants[0].PlantId, new SetDecisionRequest { Decision = "keep" });
        await LaterMigrationColumns.RemoveColumnAsync(db);

        var constraints = await ConstraintsAsync(db);
        var data = await DataAsync(db);
        // Postgres cuts identifiers at 63 characters.
        foreach (var name in HandWritten) Assert.Contains(name[..Math.Min(63, name.Length)] + ":", constraints);
        Assert.Equal(0L, await TablesAsync(db));

        await migrator.MigrateAsync(Migration);
        Assert.Equal(2L, await TablesAsync(db));
        Assert.Equal(constraints, await ConstraintsAsync(db));
        Assert.Equal(data, await DataAsync(db));

        // The new constraints exist.
        var seeds = string.Join(",", await Query<string>(db,
            "SELECT conname AS \"Value\" FROM pg_constraint WHERE conrelid::regclass::text IN ('pollinations','seed_lots') ORDER BY 1"));
        foreach (var name in new[]
        {
            "CK_pollinations_self_same_parent", "CK_seed_lots_sown_within_count", "CK_seed_lots_sown_count", "CK_seed_lots_seed_count",
            "FK_pollinations_project_items_project_id_mother_plant_id", "FK_pollinations_project_items_project_id_father_plant_id",
            "FK_seed_lots_pollinations_project_id_pollination_id", "AK_pollinations_project_id_id", "AK_seed_lots_project_id_id",
        })
        {
            Assert.Contains(name, seeds);
        }

        // Down removes only the two tables.
        await migrator.MigrateAsync(Before);
        Assert.Equal(0L, await TablesAsync(db));
        Assert.Equal(constraints, await ConstraintsAsync(db));
        Assert.Equal(data, await DataAsync(db));

        // And up again (to this migration: later ones change project_items, see SowingsMigrationTests).
        await migrator.MigrateAsync(Migration);
        Assert.Equal(2L, await TablesAsync(db));
        Assert.Equal(constraints, await ConstraintsAsync(db));
        Assert.False(db.Database.HasPendingModelChanges());
    }
}
