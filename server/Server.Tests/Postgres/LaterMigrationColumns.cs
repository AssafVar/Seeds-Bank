using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Tests.Postgres;

// Columns that later migrations add (project_items.sowing_item_id from AddSowings, the AI columns from
// AddAiConsentAndTraitAiFields). The migration tests seed and read through the current model while the database
// is still at an older migration, and the model writes those columns, so for the seeding only the column is added by hand
// and removed again before the migrations run, so the migration under test
// finds the schema exactly as its predecessor left it. The same goes for the
// AI columns of AddAiConsentAndTraitAiFields (users, trait definitions, trait
// options), added only where the table already exists.
internal static class LaterMigrationColumns
{
    public static Task AddColumnAsync(AppDbContext db) =>
        db.Database.ExecuteSqlRawAsync(
            "ALTER TABLE project_items ADD COLUMN IF NOT EXISTS sowing_item_id bigint; " +
            "ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS ai_consent_at timestamp, ADD COLUMN IF NOT EXISTS ai_consent_version smallint, ADD COLUMN IF NOT EXISTS ai_consent_notice varchar(64); " +
            "ALTER TABLE IF EXISTS trait_definitions ADD COLUMN IF NOT EXISTS ai_suggest boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS ai_less_reliable boolean NOT NULL DEFAULT false, ADD COLUMN IF NOT EXISTS ai_how_to_judge varchar(300); " +
            "ALTER TABLE IF EXISTS trait_options ADD COLUMN IF NOT EXISTS ai_note varchar(300)");

    public static Task RemoveColumnAsync(AppDbContext db) =>
        db.Database.ExecuteSqlRawAsync(
            "ALTER TABLE project_items DROP COLUMN IF EXISTS sowing_item_id; " +
            "ALTER TABLE IF EXISTS users DROP COLUMN IF EXISTS ai_consent_at, DROP COLUMN IF EXISTS ai_consent_version, DROP COLUMN IF EXISTS ai_consent_notice; " +
            "ALTER TABLE IF EXISTS trait_definitions DROP COLUMN IF EXISTS ai_suggest, DROP COLUMN IF EXISTS ai_less_reliable, DROP COLUMN IF EXISTS ai_how_to_judge; " +
            "ALTER TABLE IF EXISTS trait_options DROP COLUMN IF EXISTS ai_note");
}
