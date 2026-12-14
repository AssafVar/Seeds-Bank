using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddStorageDeletionOutbox : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "storage_deletions",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    object_key = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'"),
                    attempts = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    next_attempt_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_storage_deletions", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_storage_deletions_next_attempt_at",
                table: "storage_deletions",
                column: "next_attempt_at");

            migrationBuilder.CreateIndex(
                name: "IX_storage_deletions_object_key",
                table: "storage_deletions",
                column: "object_key");

            // Every way a photo row can disappear (the photo's own delete, a plant delete, undo of a sowing,
            // a cascade from the project) must leave the two stored objects in the outbox, and the only hook
            // none of them can bypass is the database. AFTER DELETE ... FOR EACH ROW fires for cascades too,
            // and the insert commits or rolls back together with the delete.
            // The function names its table with the schema, so it cannot be redirected by a search_path.
            // It reads object_key and thumb_key by name: renaming either column means redefining this function.
            // TRUNCATE and a restore from a dump do not fire row triggers; the storage sweep (StorageCleaner)
            // finds the objects they leave behind, because no row points to them any more.
            migrationBuilder.Sql(
                "CREATE FUNCTION plant_photos_queue_object_deletion() RETURNS trigger AS $$ " +
                "BEGIN " +
                "INSERT INTO public.storage_deletions (object_key) VALUES (OLD.object_key), (OLD.thumb_key); " +
                "RETURN OLD; " +
                "END; $$ LANGUAGE plpgsql;");
            migrationBuilder.Sql(
                "CREATE TRIGGER trg_plant_photos_queue_object_deletion AFTER DELETE ON plant_photos " +
                "FOR EACH ROW EXECUTE FUNCTION plant_photos_queue_object_deletion();");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DROP TRIGGER IF EXISTS trg_plant_photos_queue_object_deletion ON plant_photos;");
            migrationBuilder.Sql("DROP FUNCTION IF EXISTS plant_photos_queue_object_deletion();");
            migrationBuilder.DropTable(
                name: "storage_deletions");
        }
    }
}
