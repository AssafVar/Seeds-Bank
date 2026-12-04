using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddPollinationsAndSeedLots : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "pollinations",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    mother_plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: true),
                    father_plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: true),
                    mother_removed_tag = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    father_removed_tag = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    is_self = table.Column<bool>(type: "boolean", nullable: false),
                    pollinated_on = table.Column<DateOnly>(type: "date", nullable: false),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    batch_id = table.Column<Guid>(type: "uuid", nullable: true),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pollinations", x => x.id);
                    table.UniqueConstraint("AK_pollinations_project_id_id", x => new { x.project_id, x.id });
                    table.CheckConstraint("CK_pollinations_father", "(father_plant_id IS NOT NULL) <> (father_removed_tag IS NOT NULL)");
                    table.CheckConstraint("CK_pollinations_mother", "(mother_plant_id IS NOT NULL) <> (mother_removed_tag IS NOT NULL)");
                    table.CheckConstraint("CK_pollinations_note_length", "note IS NULL OR char_length(note) <= 500");
                    table.CheckConstraint("CK_pollinations_self_same_parent", "NOT is_self OR mother_plant_id IS NOT DISTINCT FROM father_plant_id");
                    table.ForeignKey(
                        name: "FK_pollinations_project_items_project_id_father_plant_id",
                        columns: x => new { x.project_id, x.father_plant_id },
                        principalTable: "project_items",
                        principalColumns: new[] { "project_id", "plant_id" });
                    table.ForeignKey(
                        name: "FK_pollinations_project_items_project_id_mother_plant_id",
                        columns: x => new { x.project_id, x.mother_plant_id },
                        principalTable: "project_items",
                        principalColumns: new[] { "project_id", "plant_id" });
                    table.ForeignKey(
                        name: "FK_pollinations_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "seed_lots",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    pollination_id = table.Column<long>(type: "bigint", nullable: false),
                    harvested_on = table.Column<DateOnly>(type: "date", nullable: true),
                    seed_count = table.Column<int>(type: "integer", nullable: true),
                    sown_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    storage_location = table.Column<string>(type: "citext", nullable: true),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    row_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_seed_lots", x => x.id);
                    table.UniqueConstraint("AK_seed_lots_project_id_id", x => new { x.project_id, x.id });
                    table.CheckConstraint("CK_seed_lots_note_length", "note IS NULL OR char_length(note) <= 500");
                    table.CheckConstraint("CK_seed_lots_seed_count", "seed_count IS NULL OR seed_count BETWEEN 0 AND 100000");
                    table.CheckConstraint("CK_seed_lots_sown_count", "sown_count >= 0");
                    table.CheckConstraint("CK_seed_lots_sown_within_count", "(seed_count IS NULL AND sown_count = 0) OR (seed_count IS NOT NULL AND sown_count <= seed_count)");
                    table.CheckConstraint("CK_seed_lots_storage_length", "storage_location IS NULL OR char_length(storage_location) <= 100");
                    table.ForeignKey(
                        name: "FK_seed_lots_pollinations_project_id_pollination_id",
                        columns: x => new { x.project_id, x.pollination_id },
                        principalTable: "pollinations",
                        principalColumns: new[] { "project_id", "id" });
                    table.ForeignKey(
                        name: "FK_seed_lots_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_pollinations_project_id_batch_id",
                table: "pollinations",
                columns: new[] { "project_id", "batch_id" });

            migrationBuilder.CreateIndex(
                name: "IX_pollinations_project_id_father_plant_id",
                table: "pollinations",
                columns: new[] { "project_id", "father_plant_id" });

            migrationBuilder.CreateIndex(
                name: "IX_pollinations_project_id_mother_plant_id",
                table: "pollinations",
                columns: new[] { "project_id", "mother_plant_id" });

            migrationBuilder.CreateIndex(
                name: "IX_pollinations_project_id_pollinated_on_id",
                table: "pollinations",
                columns: new[] { "project_id", "pollinated_on", "id" },
                descending: new[] { false, true, true });

            migrationBuilder.CreateIndex(
                name: "IX_seed_lots_project_id_created_at_id",
                table: "seed_lots",
                columns: new[] { "project_id", "created_at", "id" });

            migrationBuilder.CreateIndex(
                name: "IX_seed_lots_project_id_harvested_on_id",
                table: "seed_lots",
                columns: new[] { "project_id", "harvested_on", "id" },
                descending: new[] { false, true, true })
                .Annotation("Npgsql:IndexNullSortOrder", new[] { NullSortOrder.NullsLast, NullSortOrder.NullsLast, NullSortOrder.NullsLast });

            migrationBuilder.CreateIndex(
                name: "IX_seed_lots_project_id_pollination_id",
                table: "seed_lots",
                columns: new[] { "project_id", "pollination_id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "seed_lots");

            migrationBuilder.DropTable(
                name: "pollinations");
        }
    }
}
