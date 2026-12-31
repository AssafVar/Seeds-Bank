using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql;
using SeedsBank.Server.Data;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Postgres;

// AddAiConsentAndTraitAiFields (step 9, M1): three nullable user columns, three trait columns and one option
// column, each with a default that leaves every existing row valid and AI off. Needs Postgres.
public class AiConsentMigrationTests
{
    private const string Before = "20261214203230_AddObservationClientId";
    private const string Migration = "20261226140351_AddAiConsentAndTraitAiFields";

    private static async Task<List<T>> Query<T>(AppDbContext db, string sql) => await db.Database.SqlQueryRaw<T>(sql).ToListAsync();

    private static async Task<long> ColumnsAsync(AppDbContext db) =>
        (await Query<long>(db,
            "SELECT count(*) AS \"Value\" FROM information_schema.columns WHERE (table_name = 'users' AND column_name IN ('ai_consent_at','ai_consent_version','ai_consent_notice')) " +
            "OR (table_name = 'trait_definitions' AND column_name IN ('ai_suggest','ai_less_reliable','ai_how_to_judge')) OR (table_name = 'trait_options' AND column_name = 'ai_note')")).Single();

    private static async Task<List<string>> ConstraintsAsync(AppDbContext db) =>
        await Query<string>(db,
            "SELECT conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid) AS \"Value\" FROM pg_constraint " +
            "WHERE conrelid::regclass::text IN ('users','trait_definitions','trait_options','plant_observations') ORDER BY 1");

    private static async Task<string> DataAsync(AppDbContext db) =>
        string.Join("\n", await Query<string>(db, "SELECT \"userId\" || '|' || email || '|' || \"isAdmin\"::text AS \"Value\" FROM users ORDER BY \"userId\""))
        + "\n" + string.Join("\n", await Query<string>(db,
            "SELECT t.id || '|' || t.name || '|' || t.type || '|' || t.weight FROM trait_definitions t ORDER BY t.id"))
        + "\n" + string.Join("\n", await Query<string>(db, "SELECT o.id || '|' || o.label || '|' || o.position AS \"Value\" FROM trait_options o ORDER BY o.id"))
        + "\n" + string.Join("\n", await Query<string>(db,
            "SELECT o.id || '|' || o.source || '|' || o.confirmed::text AS \"Value\" FROM plant_observations o ORDER BY o.id"));

    [PostgresFact]
    public async Task Up_keeps_every_existing_row_with_ai_off_and_down_restores_the_old_schema()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var migrator = db.GetService<IMigrator>();
        await migrator.MigrateAsync(Before);

        // Existing data: two users, a project with a number trait, a category trait with options, and observations.
        await db.Database.ExecuteSqlRawAsync("INSERT INTO users (\"userId\", email, password, \"isAdmin\", \"securityStamp\") VALUES ('u1','a@example.com','x',false,'s1'), ('u2','b@example.com','x',true,'s2')");
        await db.Database.ExecuteSqlRawAsync("INSERT INTO projects (project_id, user_id, project_name, plant_type, start_date, last_update) VALUES ('p1','u1','Tomatoes','Vegetable', now(), now())");
        await db.Database.ExecuteSqlRawAsync("INSERT INTO trait_definitions (project_id, name, type) VALUES ('p1','Weight','number'), ('p1','Colour','category')");
        await db.Database.ExecuteSqlRawAsync("INSERT INTO trait_options (trait_id, label, position) SELECT id, l, p FROM trait_definitions, (VALUES ('Red',1),('Yellow',2)) v(l,p) WHERE name = 'Colour'");
        var before = await DataAsync(db);
        var constraintsBefore = await ConstraintsAsync(db);
        Assert.Equal(0L, await ColumnsAsync(db));

        await migrator.MigrateAsync(Migration);

        Assert.Equal(7L, await ColumnsAsync(db));
        Assert.Equal(before, await DataAsync(db));
        Assert.Equal(0L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM users WHERE ai_consent_at IS NOT NULL OR ai_consent_version IS NOT NULL OR ai_consent_notice IS NOT NULL")).Single());
        Assert.Equal(2L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM trait_definitions WHERE ai_suggest = false AND ai_less_reliable = false AND ai_how_to_judge IS NULL")).Single());
        Assert.Equal(2L, (await Query<long>(db, "SELECT count(*) AS \"Value\" FROM trait_options WHERE ai_note IS NULL")).Single());
        var constraintsAfter = await ConstraintsAsync(db);
        Assert.All(constraintsBefore, c => Assert.Contains(c, constraintsAfter));
        Assert.Equal(4, constraintsAfter.Count - constraintsBefore.Count);

        // The new rules hold in the database itself.
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync("UPDATE trait_definitions SET ai_suggest = true WHERE name = 'Weight'"));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync($"UPDATE trait_definitions SET ai_how_to_judge = '{new string('x', 301)}' WHERE name = 'Colour'"));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync($"UPDATE trait_options SET ai_note = '{new string('x', 301)}'"));
        await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync("UPDATE users SET ai_consent_at = now() WHERE \"userId\" = 'u1'"));
        await db.Database.ExecuteSqlRawAsync("UPDATE trait_definitions SET ai_suggest = true, ai_how_to_judge = 'ripe fruit' WHERE name = 'Colour'");
        await db.Database.ExecuteSqlRawAsync("UPDATE users SET ai_consent_at = now(), ai_consent_version = 1, ai_consent_notice = 'abc' WHERE \"userId\" = 'u1'");

        await migrator.MigrateAsync(Before);

        Assert.Equal(0L, await ColumnsAsync(db));
        Assert.Equal(before, await DataAsync(db));
        Assert.Equal(constraintsBefore, await ConstraintsAsync(db));
    }

    [PostgresFact]
    public async Task The_models_ai_fields_round_trip_on_the_migrated_schema_and_a_confirmed_check_still_holds()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var s = new TestServices(db);
        await s.ProjectAsync("u1", "p1");
        var trait = await s.Traits.CreateAsync("p1", new SeedsBank.Server.DTOs.CreateTraitRequest
        {
            Name = "Colour", Type = "category", Options = new() { "Red", "Yellow" }, AiSuggest = true, AiHowToJudge = "ripe fruit",
            AiOptionNotes = new() { "dark", null },
        });
        db.Users.Add(new User { UserId = "u9", Email = "z@example.com", Password = "x" });
        await db.SaveChangesAsync();
        var consent = new AiConsentService(db, Microsoft.Extensions.Options.Options.Create(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435" }), TimeProvider.System);
        Assert.Equal(AiConsentOutcome.Done, await consent.SetAsync("u9", true, 1, default));

        await using var read = pg.NewContext();
        var stored = await read.TraitDefinitions.AsNoTracking().Include(t => t.Options).SingleAsync(t => t.Id == trait.Id);
        Assert.True(stored.AiSuggest);
        Assert.Equal("ripe fruit", stored.AiHowToJudge);
        Assert.Equal(new string?[] { "dark", null }, stored.Options.OrderBy(o => o.Position).Select(o => o.AiNote));
        Assert.True(await new AiConsentService(read, Microsoft.Extensions.Options.Options.Create(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435" }), TimeProvider.System)
            .HasValidConsentAsync("u9", default));
        Assert.Equal(AiHost.RequiredConsentId(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435" }),
            (await read.Users.AsNoTracking().SingleAsync(u => u.UserId == "u9")).AiConsentNotice);
    }

    [PostgresFact]
    public async Task On_postgres_the_unconfirmed_ai_filter_gives_the_same_answers_as_in_memory()
    {
        using var pg = TestDbContextFactory.CreatePostgres();
        await using var db = pg.NewContext();
        var s = new TestServices(db);
        var p = await s.ProjectAsync("u1", "p1");
        var f1 = await s.CrossAsync(p, await s.FounderAsync(p), await s.FounderAsync(p), "Roma", count: 2);
        var (plant, other) = (f1.Plants[0], f1.Plants[1]);
        var colour = await s.AddTraitAsync(p, "Colour", TraitTypes.Category, "Red", "Yellow");
        await s.ScoreAsync(p, new[] { plant }, colour, "Red", new DateOnly(2026, 6, 1));
        foreach (var (pl, on, confirmed) in new[] { (plant, new DateOnly(2026, 7, 1), false), (other, new DateOnly(2026, 7, 1), false) })
        {
            db.PlantObservations.Add(new PlantObservation
            {
                ProjectId = p, PlantId = pl.PlantId, TraitId = colour.Id, OptionId = colour.Options[1].Id, ObservedOn = on,
                Source = ObservationSources.AiSuggested, Confirmed = confirmed, CreatedAt = DateTime.UtcNow,
                // M2 (AddAiRuns): an unconfirmed suggestion always carries the model's confidence.
                AiConfidence = confirmed ? null : "low",
            });
        }
        await db.SaveChangesAsync();

        var latest = await LatestValues.LoadAsync(db, p, new[] { plant.PlantId, other.PlantId });
        var stability = await LatestValues.LoadForStabilityAsync(db, p, null);

        Assert.Equal("Red", Assert.Single(latest[plant.PlantId]).OptionLabel);
        Assert.False(latest.ContainsKey(other.PlantId));
        Assert.Equal(1, stability.Values.SelectMany(x => x).SelectMany(x => x.Values).Count());
    }
}
