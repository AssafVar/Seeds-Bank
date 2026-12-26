using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// AddSowings: three new tables and one nullable column (with its composite
// foreign key and index) on project_items. The hand-written constraints, the
// existing rows and the earlier seed tables must come through going up and
// going down. Needs Postgres.
public class SowingsMigrationTests
{
    private const string Before = "20261204170732_AddPollinationsAndSeedLots";
    private const string Migration = "20261204200456_AddSowings";
    private const string NewForeignKey = "FK_project_items_sowing_items_project_id_sowing_item_id";

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    private static async Task<List<string>> ConstraintsAsync(AppDbContext db) =>
        await Query<string>(db,
            "SELECT conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid) AS \"Value\" FROM pg_constraint " +
            "WHERE conrelid::regclass::text IN ('project_items','selection_decisions','trait_definitions','trait_options','plant_observations','pollinations','seed_lots','populations','lines') ORDER BY 1");

    private static async Task<string> DataAsync(AppDbContext db) =>
        string.Join("\n", await Query<string>(db,
            "SELECT i.plant_id || '|' || i.tag || '|' || i.population_id || '|' || i.row_version || '|' || coalesce(d.decision, '-') AS \"Value\" " +
            "FROM project_items i LEFT JOIN selection_decisions d ON d.plant_id = i.plant_id ORDER BY i.plant_id"))
        + "\n" + string.Join("\n", await Query<string>(db,
            "SELECT l.id || '|' || l.seed_count || '|' || l.sown_count || '|' || l.row_version AS \"Value\" FROM seed_lots l ORDER BY l.id"));

    private static async Task<long> TablesAsync(AppDbContext db) =>
        (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.tables WHERE table_name IN ('sowings','sowing_items','sowing_populations')")).Single();

    private static async Task<long> ColumnAsync(AppDbContext db) =>
        (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE table_name = 'project_items' AND column_name = 'sowing_item_id'")).Single();

    [PostgresFact]
    public async Task Up_and_down_keep_the_hand_written_constraints_the_seed_tables_and_every_row()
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
        await s.KeepAsync("p1", f1.Plants[0].PopulationId, f1.Plants[0]);
        var pollination = (await s.SelfAsync("p1", f1.Plants[0].PopulationId, new[] { f1.Plants[0] })).Pollinations[0];
        await s.Pollinations.AddLotAsync("p1", pollination.Id, new SeedLotRequest { SeedCount = 12 });
        db.ChangeTracker.Clear();
        await LaterMigrationColumns.RemoveColumnAsync(db);

        var constraints = await ConstraintsAsync(db);
        var data = await DataAsync(db);
        Assert.Equal(0L, await TablesAsync(db));
        Assert.Equal(0L, await ColumnAsync(db));
        Assert.Contains(constraints, c => c.Contains("AK_project_items_project_id_plant_id_population_id"));
        Assert.Contains(constraints, c => c.Contains("FK_selection_decisions_project_items_project_id_plant_id_population_id"[..63]));

        await migrator.MigrateAsync(Migration);
        Assert.Equal(3L, await TablesAsync(db));
        Assert.Equal(1L, await ColumnAsync(db));
        Assert.Equal(data, await DataAsync(db));
        // Every existing plant has no sowing; every earlier constraint is untouched; exactly one is added to project_items.
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM project_items WHERE sowing_item_id IS NOT NULL")).Single());
        var after = await ConstraintsAsync(db);
        Assert.All(constraints, c => Assert.Contains(c, after));
        var added = after.Where(c => c.StartsWith("project_items:", StringComparison.Ordinal) && !constraints.Contains(c)).ToList();
        Assert.Single(added);
        Assert.Contains(NewForeignKey, added[0]);
        Assert.Contains("FOREIGN KEY (project_id, sowing_item_id) REFERENCES sowing_items(project_id, id)", added[0]);

        // The new constraints exist.
        var names = string.Join(",", await Query<string>(db,
            "SELECT conname AS \"Value\" FROM pg_constraint WHERE conrelid::regclass::text IN ('sowings','sowing_items','sowing_populations') ORDER BY 1"));
        foreach (var name in new[]
        {
            "CK_sowings_total", "CK_sowing_items_quantity", "AK_sowings_project_id_id", "AK_sowing_items_project_id_id",
            "FK_sowing_items_seed_lots_project_id_lot_id", "FK_sowing_items_sowings_project_id_sowing_id",
            "FK_sowing_populations_populations_project_id_population_id", "FK_sowing_populations_sowings_project_id_sowing_id",
        })
        {
            Assert.Contains(name, names);
        }

        // Down removes only what AddSowings added.
        await migrator.MigrateAsync(Before);
        Assert.Equal(0L, await TablesAsync(db));
        Assert.Equal(0L, await ColumnAsync(db));
        Assert.Equal(constraints, await ConstraintsAsync(db));
        Assert.Equal(data, await DataAsync(db));

        // And up again (to this migration: later ones add their own constraints), with the model in step with the snapshot.
        await migrator.MigrateAsync(Migration);
        Assert.Equal(3L, await TablesAsync(db));
        Assert.Equal(after, await ConstraintsAsync(db));
        Assert.False(db.Database.HasPendingModelChanges());
    }

    [PostgresFact]
    public async Task Every_foreign_key_that_points_at_project_items_is_covered_by_the_undo_blockers()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();

        // Every (table, columns) that references project_items, from the catalog.
        var rows = await Query<string>(db,
            "SELECT c.conrelid::regclass::text || '|' || string_agg(a.attname, ',' ORDER BY a.attname) AS \"Value\" " +
            "FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) " +
            "WHERE c.contype = 'f' AND c.confrelid = 'project_items'::regclass GROUP BY c.oid, c.conrelid");
        Assert.NotEmpty(rows);

        var covered = SeedsBank.Server.Services.Seeds.SowingUndoGuard.CoveredReferrers;
        foreach (var row in rows)
        {
            var parts = row.Split('|');
            var table = parts[0];
            var columns = parts[1].Split(',').Where(c => c != "project_id" && c != "population_id");
            // A foreign key out of project_items to sowing_items is the sowing's own link (project_items.sowing_item_id
            // points the other way: it references sowing_items, so it is not in this list). Every referrer must be covered.
            Assert.True(columns.All(c => covered.Any(x => x.Table == table && x.Column == c)),
                $"project_items is referenced by {table}({parts[1]}), which the undo blockers do not cover. " +
                "Add it to SowingUndoGuard (and its check) so undo cannot delete a plant that table still needs.");
        }

        // And the list has no entry that no longer exists.
        foreach (var (table, column) in covered)
        {
            Assert.Contains(rows, r => r.StartsWith(table + "|", StringComparison.Ordinal) && r.Split('|')[1].Split(',').Contains(column));
        }
    }
}
