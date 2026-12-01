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

            BackfillFromLegacyColumns(migrationBuilder);
        }

        // Moves the four legacy plant columns (fruit_color, fruit_weight,
        // seed_color, seed_weight) into trait definitions and observations.
        // Set-based, in the migration's transaction, one fixed SQL text with no
        // data spliced into it. The legacy columns are only read, never changed.
        //
        // Everything is scoped by project_id: a project's colours become that
        // project's options and nobody else's. A definition exists only for a
        // field with at least one non-empty value in that project. Empty means
        // NULL, blank or "---".
        private static void BackfillFromLegacyColumns(MigrationBuilder migrationBuilder)
        {
            // The four legacy fields and what they become.
            migrationBuilder.Sql("""
                CREATE TEMP TABLE _tb_fields (field text PRIMARY KEY, name text NOT NULL, unit text, display_order int NOT NULL, is_colour bool NOT NULL);
                INSERT INTO _tb_fields VALUES
                  ('fruit_color',  'Fruit colour', NULL, 10, true),
                  ('fruit_weight', 'Fruit weight', 'g',  20, false),
                  ('seed_color',   'Seed colour',  NULL, 30, true),
                  ('seed_weight',  'Seed weight',  'mg', 40, false);
                """);

            // One row per non-empty legacy value. v is trimmed. A weight is
            // numeric only when the regex says it surely casts (a failed cast
            // would abort the whole migration): comma or dot as the decimal
            // mark, at most 12 integer and 6 decimal digits, no sign, no exponent.
            migrationBuilder.Sql("""
                CREATE TEMP TABLE _tb_vals AS
                SELECT i.project_id, i.plant_id, i.created_at, f.field, f.v,
                       (NOT fd.is_colour AND replace(f.v, ',', '.') ~ '^[0-9]{1,12}([.][0-9]{1,6})?$') AS is_num
                FROM project_items i
                CROSS JOIN LATERAL (
                    SELECT x.field, regexp_replace(x.raw, '^\s+|\s+$', '', 'g') AS v
                    FROM (VALUES
                        ('fruit_color',  i.fruit_color::text),
                        ('fruit_weight', i.fruit_weight::text),
                        ('seed_color',   i.seed_color::text),
                        ('seed_weight',  i.seed_weight::text)) AS x(field, raw)
                    WHERE x.raw IS NOT NULL
                ) f
                JOIN _tb_fields fd ON fd.field = f.field
                WHERE f.v <> '' AND f.v <> '---';
                """);

            // slot 'main' is the trait of the field; 'text' is the companion that
            // keeps the non-numeric weights verbatim.
            migrationBuilder.Sql("""
                ALTER TABLE _tb_vals ADD COLUMN slot text;
                UPDATE _tb_vals SET slot = CASE WHEN is_num OR field IN ('fruit_color', 'seed_color') THEN 'main' ELSE 'text' END;
                """);

            // The traits to create: per project and field, only when it has values.
            migrationBuilder.Sql("""
                CREATE TEMP TABLE _tb_plan AS
                SELECT g.project_id, g.field, g.slot,
                       CASE WHEN g.slot = 'text' THEN fd.name || ' (text)' ELSE fd.name END AS name,
                       CASE
                           WHEN g.slot = 'text' THEN 'text'
                           WHEN NOT fd.is_colour THEN 'number'
                           WHEN g.distinct_values <= 30 AND g.max_length <= 100 THEN 'category'
                           ELSE 'text'
                       END AS type,
                       CASE WHEN g.slot = 'main' AND NOT fd.is_colour THEN fd.unit END AS unit,
                       CASE WHEN g.slot = 'text' THEN fd.display_order + 1 ELSE fd.display_order END AS display_order
                FROM (
                    SELECT project_id, field, slot, count(DISTINCT v::citext) AS distinct_values, max(length(v)) AS max_length
                    FROM _tb_vals
                    GROUP BY project_id, field, slot
                ) g
                JOIN _tb_fields fd ON fd.field = g.field;
                """);

            migrationBuilder.Sql("""
                INSERT INTO trait_definitions (project_id, name, type, unit, display_order)
                SELECT project_id, name, type, unit, display_order FROM _tb_plan;
                """);

            // Colour options: the distinct values (case-insensitive), spelled as
            // the earliest plant spelled them, in order of first appearance.
            migrationBuilder.Sql("""
                INSERT INTO trait_options (trait_id, label, position)
                SELECT t.id, d.label,
                       row_number() OVER (PARTITION BY d.project_id, d.field ORDER BY d.first_created, d.first_plant)
                FROM (
                    SELECT DISTINCT ON (project_id, field, v::citext)
                           project_id, field, v AS label, created_at AS first_created, plant_id AS first_plant
                    FROM _tb_vals
                    WHERE slot = 'main' AND field IN ('fruit_color', 'seed_color')
                    ORDER BY project_id, field, v::citext, created_at, plant_id
                ) d
                JOIN _tb_plan p ON p.project_id = d.project_id AND p.field = d.field AND p.slot = 'main' AND p.type = 'category'
                JOIN trait_definitions t ON t.project_id = p.project_id AND t.name = p.name;
                """);

            // One observation per non-empty value, dated the day the plant was
            // created, typed and confirmed.
            migrationBuilder.Sql("""
                INSERT INTO plant_observations
                    (project_id, plant_id, trait_id, numeric_value, text_value, bool_value, option_id, observed_on, source, confirmed, note, created_at)
                SELECT v.project_id, v.plant_id, t.id,
                       CASE WHEN p.type = 'number' THEN replace(v.v, ',', '.')::numeric END,
                       CASE WHEN p.type = 'text' THEN left(v.v, 500) END,
                       NULL,
                       o.id,
                       v.created_at::date, 'typed', true, NULL, v.created_at
                FROM _tb_vals v
                JOIN _tb_plan p ON p.project_id = v.project_id AND p.field = v.field AND p.slot = v.slot
                JOIN trait_definitions t ON t.project_id = p.project_id AND t.name = p.name
                LEFT JOIN trait_options o ON p.type = 'category' AND o.trait_id = t.id AND o.label = v.v::citext;
                """);

            migrationBuilder.Sql("DROP TABLE _tb_plan; DROP TABLE _tb_vals; DROP TABLE _tb_fields;");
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
