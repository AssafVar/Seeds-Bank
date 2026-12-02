using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddSelectionTargetsAndDecisions : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "cut_bool",
                table: "trait_definitions",
                type: "boolean",
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "cut_max",
                table: "trait_definitions",
                type: "numeric(18,6)",
                precision: 18,
                scale: 6,
                nullable: true);

            migrationBuilder.AddColumn<decimal>(
                name: "cut_min",
                table: "trait_definitions",
                type: "numeric(18,6)",
                precision: 18,
                scale: 6,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "cut_option_id",
                table: "trait_definitions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "desired_option_id",
                table: "trait_definitions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "targets_updated_at",
                table: "trait_definitions",
                type: "timestamp without time zone",
                nullable: true);

            migrationBuilder.AddColumn<short>(
                name: "weight",
                table: "trait_definitions",
                type: "smallint",
                nullable: false,
                defaultValue: (short)0);

            migrationBuilder.AddUniqueConstraint(
                name: "AK_populations_project_id_id",
                table: "populations",
                columns: new[] { "project_id", "id" });

            // Hand-written (not in the EF model; see AppDbContext). The target of
            // selection_decisions' key, so a decision can only name a plant that
            // is in that population. Never referenced by EF.
            migrationBuilder.AddUniqueConstraint(
                name: "AK_project_items_project_id_plant_id_population_id",
                table: "project_items",
                columns: new[] { "project_id", "plant_id", "population_id" });

            migrationBuilder.CreateTable(
                name: "selection_decisions",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    population_id = table.Column<int>(type: "integer", nullable: false),
                    plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    decision = table.Column<string>(type: "text", nullable: false),
                    note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    decided_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_selection_decisions", x => x.id);
                    table.CheckConstraint("CK_selection_decisions_decision", "decision IN ('keep', 'maybe', 'discard')");
                    table.CheckConstraint("CK_selection_decisions_note_length", "note IS NULL OR char_length(note) <= 500");
                    table.ForeignKey(
                        name: "FK_selection_decisions_populations_project_id_population_id",
                        columns: x => new { x.project_id, x.population_id },
                        principalTable: "populations",
                        principalColumns: new[] { "project_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_cut_bool",
                table: "trait_definitions",
                sql: "cut_bool IS NULL OR type = 'boolean'");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_cut_min_max",
                table: "trait_definitions",
                sql: "cut_min IS NULL OR cut_max IS NULL OR cut_min <= cut_max");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_cut_number",
                table: "trait_definitions",
                sql: "(cut_min IS NULL AND cut_max IS NULL) OR type = 'number'");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_cut_option",
                table: "trait_definitions",
                sql: "cut_option_id IS NULL OR type IN ('scale', 'category')");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_desired_option",
                table: "trait_definitions",
                sql: "desired_option_id IS NULL OR type = 'category'");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_weight",
                table: "trait_definitions",
                sql: "weight BETWEEN 0 AND 5");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_weight_type",
                table: "trait_definitions",
                sql: "type <> 'text' OR weight = 0");

            migrationBuilder.CreateIndex(
                name: "IX_selection_decisions_project_id_plant_id",
                table: "selection_decisions",
                columns: new[] { "project_id", "plant_id" });

            migrationBuilder.CreateIndex(
                name: "IX_selection_decisions_project_id_population_id_decision",
                table: "selection_decisions",
                columns: new[] { "project_id", "population_id", "decision" });

            migrationBuilder.CreateIndex(
                name: "IX_selection_decisions_project_id_population_id_plant_id",
                table: "selection_decisions",
                columns: new[] { "project_id", "population_id", "plant_id" },
                unique: true);

            // Hand-written foreign keys (not in the EF model; see AppDbContext).
            // The plant must be in the decision's project AND population. The
            // service deletes a moving plant's decisions before the move.
            migrationBuilder.AddForeignKey(
                name: "FK_selection_decisions_project_items_project_id_plant_id_population_id",
                table: "selection_decisions",
                columns: new[] { "project_id", "plant_id", "population_id" },
                principalTable: "project_items",
                principalColumns: new[] { "project_id", "plant_id", "population_id" },
                onDelete: ReferentialAction.Cascade);

            // A target option must be one of this trait's own options (MATCH
            // SIMPLE: a null option is not checked). NO ACTION: an option that is
            // a target cannot be deleted alone, but deleting the trait still works.
            migrationBuilder.AddForeignKey(
                name: "FK_trait_definitions_trait_options_id_desired_option_id",
                table: "trait_definitions",
                columns: new[] { "id", "desired_option_id" },
                principalTable: "trait_options",
                principalColumns: new[] { "trait_id", "id" },
                onDelete: ReferentialAction.NoAction);

            migrationBuilder.AddForeignKey(
                name: "FK_trait_definitions_trait_options_id_cut_option_id",
                table: "trait_definitions",
                columns: new[] { "id", "cut_option_id" },
                principalTable: "trait_options",
                principalColumns: new[] { "trait_id", "id" },
                onDelete: ReferentialAction.NoAction);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_trait_definitions_trait_options_id_desired_option_id",
                table: "trait_definitions");

            migrationBuilder.DropForeignKey(
                name: "FK_trait_definitions_trait_options_id_cut_option_id",
                table: "trait_definitions");

            migrationBuilder.DropTable(
                name: "selection_decisions");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_project_items_project_id_plant_id_population_id",
                table: "project_items");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_cut_bool",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_cut_min_max",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_cut_number",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_cut_option",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_desired_option",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_weight",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_weight_type",
                table: "trait_definitions");

            migrationBuilder.DropUniqueConstraint(
                name: "AK_populations_project_id_id",
                table: "populations");

            migrationBuilder.DropColumn(
                name: "cut_bool",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "cut_max",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "cut_min",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "cut_option_id",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "desired_option_id",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "targets_updated_at",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "weight",
                table: "trait_definitions");
        }
    }
}
