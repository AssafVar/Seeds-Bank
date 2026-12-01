using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddTraitsAndObservations : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddUniqueConstraint(
                name: "AK_project_items_project_id_plant_id",
                table: "project_items",
                columns: new[] { "project_id", "plant_id" });

            migrationBuilder.CreateTable(
                name: "trait_definitions",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    name = table.Column<string>(type: "citext", maxLength: 100, nullable: false),
                    type = table.Column<string>(type: "text", nullable: false),
                    unit = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    min_value = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: true),
                    max_value = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: true),
                    direction = table.Column<string>(type: "text", nullable: true),
                    display_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    is_archived = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_trait_definitions", x => x.id);
                    table.UniqueConstraint("AK_trait_definitions_project_id_id", x => new { x.project_id, x.id });
                    table.CheckConstraint("CK_trait_definitions_direction", "direction IS NULL OR direction IN ('higher', 'lower', 'none')");
                    table.CheckConstraint("CK_trait_definitions_direction_type", "direction IS NULL OR type IN ('number', 'scale', 'boolean')");
                    table.CheckConstraint("CK_trait_definitions_min_max", "min_value IS NULL OR max_value IS NULL OR min_value <= max_value");
                    table.CheckConstraint("CK_trait_definitions_name_length", "char_length(name) <= 100");
                    table.CheckConstraint("CK_trait_definitions_number_only", "type = 'number' OR (unit IS NULL AND min_value IS NULL AND max_value IS NULL)");
                    table.CheckConstraint("CK_trait_definitions_type", "type IN ('number', 'scale', 'category', 'boolean', 'text')");
                    table.ForeignKey(
                        name: "FK_trait_definitions_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "trait_options",
                columns: table => new
                {
                    id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    trait_id = table.Column<int>(type: "integer", nullable: false),
                    label = table.Column<string>(type: "citext", maxLength: 100, nullable: false),
                    position = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_trait_options", x => x.id);
                    table.UniqueConstraint("AK_trait_options_trait_id_id", x => new { x.trait_id, x.id });
                    table.CheckConstraint("CK_trait_options_label_length", "char_length(label) <= 100");
                    table.ForeignKey(
                        name: "FK_trait_options_trait_definitions_trait_id",
                        column: x => x.trait_id,
                        principalTable: "trait_definitions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "plant_observations",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    trait_id = table.Column<int>(type: "integer", nullable: false),
                    numeric_value = table.Column<decimal>(type: "numeric(18,6)", precision: 18, scale: 6, nullable: true),
                    text_value = table.Column<string>(type: "text", nullable: true),
                    bool_value = table.Column<bool>(type: "boolean", nullable: true),
                    option_id = table.Column<int>(type: "integer", nullable: true),
                    observed_on = table.Column<DateOnly>(type: "date", nullable: false),
                    source = table.Column<string>(type: "text", nullable: false),
                    confirmed = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_plant_observations", x => x.id);
                    table.CheckConstraint("CK_plant_observations_one_value", "num_nonnulls(numeric_value, text_value, bool_value, option_id) = 1");
                    table.CheckConstraint("CK_plant_observations_source", "source IN ('typed', 'measured', 'ai_suggested')");
                    table.CheckConstraint("CK_plant_observations_text_length", "text_value IS NULL OR char_length(text_value) <= 500");
                    table.ForeignKey(
                        name: "FK_plant_observations_project_items_project_id_plant_id",
                        columns: x => new { x.project_id, x.plant_id },
                        principalTable: "project_items",
                        principalColumns: new[] { "project_id", "plant_id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_plant_observations_trait_definitions_project_id_trait_id",
                        columns: x => new { x.project_id, x.trait_id },
                        principalTable: "trait_definitions",
                        principalColumns: new[] { "project_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_plant_observations_trait_options_trait_id_option_id",
                        columns: x => new { x.trait_id, x.option_id },
                        principalTable: "trait_options",
                        principalColumns: new[] { "trait_id", "id" });
                });

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_option_id",
                table: "plant_observations",
                column: "option_id",
                filter: "option_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_plant_id_trait_id_observed_on_created_at~",
                table: "plant_observations",
                columns: new[] { "plant_id", "trait_id", "observed_on", "created_at", "id" },
                descending: new[] { false, false, true, true, true });

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_project_id_plant_id",
                table: "plant_observations",
                columns: new[] { "project_id", "plant_id" });

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_project_id_trait_id",
                table: "plant_observations",
                columns: new[] { "project_id", "trait_id" });

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_trait_id",
                table: "plant_observations",
                column: "trait_id");

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_trait_id_option_id",
                table: "plant_observations",
                columns: new[] { "trait_id", "option_id" });

            migrationBuilder.CreateIndex(
                name: "IX_trait_definitions_project_id_name",
                table: "trait_definitions",
                columns: new[] { "project_id", "name" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_trait_options_trait_id_label",
                table: "trait_options",
                columns: new[] { "trait_id", "label" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_trait_options_trait_id_position",
                table: "trait_options",
                columns: new[] { "trait_id", "position" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "plant_observations");

            migrationBuilder.DropTable(
                name: "trait_options");

            migrationBuilder.DropTable(
                name: "trait_definitions");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_project_items_project_id_plant_id",
                table: "project_items");
        }
    }
}
