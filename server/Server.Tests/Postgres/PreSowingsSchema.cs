using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Data;

namespace SeedsBank.Server.Tests.Postgres;

// The migration tests seed plants through the current model while the database
// is still at an older migration. The model writes project_items.sowing_item_id
// (added by AddSowings), so for the seeding only the column is added by hand
// and removed again before the migrations run, so the migration under test
// finds the schema exactly as its predecessor left it.
internal static class PreSowingsSchema
{
    public static Task AddColumnAsync(AppDbContext db) =>
        db.Database.ExecuteSqlRawAsync("ALTER TABLE project_items ADD COLUMN IF NOT EXISTS sowing_item_id bigint");

    public static Task RemoveColumnAsync(AppDbContext db) =>
        db.Database.ExecuteSqlRawAsync("ALTER TABLE project_items DROP COLUMN IF EXISTS sowing_item_id");
}
