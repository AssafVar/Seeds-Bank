using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddSowings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "sowing_item_id",
                table: "project_items",
                type: "bigint",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "sowings",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    sown_on = table.Column<DateOnly>(type: "date", nullable: false),
                    total = table.Column<int>(type: "integer", nullable: false),
                    client_request_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_sowings", x => x.id);
                    table.UniqueConstraint("AK_sowings_project_id_id", x => new { x.project_id, x.id });
                    table.CheckConstraint("CK_sowings_total", "total BETWEEN 1 AND 1000");
                    table.ForeignKey(
                        name: "FK_sowings_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "sowing_items",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    sowing_id = table.Column<long>(type: "bigint", nullable: false),
                    lot_id = table.Column<long>(type: "bigint", nullable: false),
                    quantity = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_sowing_items", x => x.id);
                    table.UniqueConstraint("AK_sowing_items_project_id_id", x => new { x.project_id, x.id });
                    table.CheckConstraint("CK_sowing_items_quantity", "quantity BETWEEN 1 AND 1000");
                    table.ForeignKey(
                        name: "FK_sowing_items_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_sowing_items_seed_lots_project_id_lot_id",
                        columns: x => new { x.project_id, x.lot_id },
                        principalTable: "seed_lots",
                        principalColumns: new[] { "project_id", "id" });
                    table.ForeignKey(
                        name: "FK_sowing_items_sowings_project_id_sowing_id",
                        columns: x => new { x.project_id, x.sowing_id },
                        principalTable: "sowings",
                        principalColumns: new[] { "project_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "sowing_populations",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    sowing_id = table.Column<long>(type: "bigint", nullable: false),
                    population_id = table.Column<int>(type: "integer", nullable: false),
                    created_population = table.Column<bool>(type: "boolean", nullable: false),
                    created_line = table.Column<bool>(type: "boolean", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_sowing_populations", x => x.id);
                    table.ForeignKey(
                        name: "FK_sowing_populations_populations_project_id_population_id",
                        columns: x => new { x.project_id, x.population_id },
                        principalTable: "populations",
                        principalColumns: new[] { "project_id", "id" });
                    table.ForeignKey(
                        name: "FK_sowing_populations_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_sowing_populations_sowings_project_id_sowing_id",
                        columns: x => new { x.project_id, x.sowing_id },
                        principalTable: "sowings",
                        principalColumns: new[] { "project_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_project_items_project_id_sowing_item_id",
                table: "project_items",
                columns: new[] { "project_id", "sowing_item_id" });

            migrationBuilder.CreateIndex(
                name: "IX_sowing_items_project_id_lot_id",
                table: "sowing_items",
                columns: new[] { "project_id", "lot_id" });

            migrationBuilder.CreateIndex(
                name: "IX_sowing_items_project_id_sowing_id",
                table: "sowing_items",
                columns: new[] { "project_id", "sowing_id" });

            migrationBuilder.CreateIndex(
                name: "IX_sowing_items_sowing_id_lot_id",
                table: "sowing_items",
                columns: new[] { "sowing_id", "lot_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_sowing_populations_project_id_population_id",
                table: "sowing_populations",
                columns: new[] { "project_id", "population_id" });

            migrationBuilder.CreateIndex(
                name: "IX_sowing_populations_project_id_sowing_id",
                table: "sowing_populations",
                columns: new[] { "project_id", "sowing_id" });

            migrationBuilder.CreateIndex(
                name: "IX_sowing_populations_sowing_id_population_id",
                table: "sowing_populations",
                columns: new[] { "sowing_id", "population_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_sowings_project_id_client_request_id",
                table: "sowings",
                columns: new[] { "project_id", "client_request_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_sowings_project_id_created_at_id",
                table: "sowings",
                columns: new[] { "project_id", "created_at", "id" });

            migrationBuilder.AddForeignKey(
                name: "FK_project_items_sowing_items_project_id_sowing_item_id",
                table: "project_items",
                columns: new[] { "project_id", "sowing_item_id" },
                principalTable: "sowing_items",
                principalColumns: new[] { "project_id", "id" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_project_items_sowing_items_project_id_sowing_item_id",
                table: "project_items");

            migrationBuilder.DropTable(
                name: "sowing_items");

            migrationBuilder.DropTable(
                name: "sowing_populations");

            migrationBuilder.DropTable(
                name: "sowings");

            migrationBuilder.DropIndex(
                name: "IX_project_items_project_id_sowing_item_id",
                table: "project_items");

            migrationBuilder.DropColumn(
                name: "sowing_item_id",
                table: "project_items");
        }
    }
}
