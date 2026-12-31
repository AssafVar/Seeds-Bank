using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddAiRuns : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "ai_confidence",
                table: "plant_observations",
                type: "character varying(6)",
                maxLength: 6,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ai_reason",
                table: "plant_observations",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "ai_run_id",
                table: "plant_observations",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "confirmed_at",
                table: "plant_observations",
                type: "timestamp without time zone",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "ai_runs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    population_id = table.Column<int>(type: "integer", nullable: true),
                    plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: true),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    kind = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    trait_ids = table.Column<string>(type: "jsonb", nullable: false),
                    proposal = table.Column<string>(type: "jsonb", nullable: true),
                    total_items = table.Column<int>(type: "integer", nullable: false),
                    done_items = table.Column<int>(type: "integer", nullable: false),
                    failed_items = table.Column<int>(type: "integer", nullable: false),
                    skipped_items = table.Column<int>(type: "integer", nullable: false),
                    queued_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    started_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    finished_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    paused_until = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    unavailable_since = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    cancel_requested = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    error_code = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    model = table.Column<string>(type: "character varying(60)", maxLength: 60, nullable: true),
                    prompt_version = table.Column<short>(type: "smallint", nullable: false),
                    notify_email = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_runs", x => x.id);
                    table.UniqueConstraint("AK_ai_runs_id_project_id", x => new { x.id, x.project_id });
                    table.CheckConstraint("CK_ai_runs_counts", "total_items >= 0 AND done_items >= 0 AND failed_items >= 0 AND skipped_items >= 0");
                    table.CheckConstraint("CK_ai_runs_kind", "kind IN ('propose', 'score', 'plant')");
                    table.CheckConstraint("CK_ai_runs_status", "status IN ('queued', 'running', 'waiting_for_ai', 'paused_cap', 'awaiting_approval', 'done', 'done_with_errors', 'cancelled', 'failed', 'approved')");
                    table.ForeignKey(
                        name: "FK_ai_runs_populations_project_id_population_id",
                        columns: x => new { x.project_id, x.population_id },
                        principalTable: "populations",
                        principalColumns: new[] { "project_id", "id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_runs_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_runs_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "userId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ai_run_items",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    run_id = table.Column<Guid>(type: "uuid", nullable: false),
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    attempts = table.Column<short>(type: "smallint", nullable: false, defaultValue: (short)0),
                    lease_until = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    started_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    finished_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: true),
                    duration_ms = table.Column<int>(type: "integer", nullable: true),
                    error_code = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_run_items", x => x.id);
                    table.CheckConstraint("CK_ai_run_items_status", "status IN ('pending', 'running', 'done', 'no_photos', 'failed', 'skipped_confirmed', 'cancelled')");
                    table.ForeignKey(
                        name: "FK_ai_run_items_ai_runs_run_id_project_id",
                        columns: x => new { x.run_id, x.project_id },
                        principalTable: "ai_runs",
                        principalColumns: new[] { "id", "project_id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_run_items_project_items_project_id_plant_id",
                        columns: x => new { x.project_id, x.plant_id },
                        principalTable: "project_items",
                        principalColumns: new[] { "project_id", "plant_id" },
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_ai_run_id",
                table: "plant_observations",
                column: "ai_run_id");

            migrationBuilder.AddCheckConstraint(
                name: "CK_plant_observations_ai_confidence",
                table: "plant_observations",
                sql: "ai_confidence IS NULL OR ai_confidence IN ('low', 'medium', 'high')");

            migrationBuilder.AddCheckConstraint(
                name: "CK_plant_observations_ai_reason_length",
                table: "plant_observations",
                sql: "ai_reason IS NULL OR char_length(ai_reason) <= 300");

            migrationBuilder.AddCheckConstraint(
                name: "CK_plant_observations_ai_unconfirmed_confidence",
                table: "plant_observations",
                sql: "source <> 'ai_suggested' OR confirmed OR ai_confidence IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_ai_run_items_finished_at_counted",
                table: "ai_run_items",
                column: "finished_at",
                filter: "status IN ('done', 'failed')");

            migrationBuilder.CreateIndex(
                name: "IX_ai_run_items_project_id_plant_id",
                table: "ai_run_items",
                columns: new[] { "project_id", "plant_id" });

            migrationBuilder.CreateIndex(
                name: "IX_ai_run_items_run_id_plant_id",
                table: "ai_run_items",
                columns: new[] { "run_id", "plant_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ai_run_items_run_id_project_id",
                table: "ai_run_items",
                columns: new[] { "run_id", "project_id" });

            migrationBuilder.CreateIndex(
                name: "IX_ai_run_items_status_run_id",
                table: "ai_run_items",
                columns: new[] { "status", "run_id" });

            migrationBuilder.CreateTable(
                name: "ai_usage_events",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    user_id = table.Column<string>(type: "text", nullable: false),
                    at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false),
                    outcome = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_usage_events", x => x.id);
                    table.ForeignKey(
                        name: "FK_ai_usage_events_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "userId",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ai_runs_one_active_plant_run",
                table: "ai_runs",
                columns: new[] { "project_id", "plant_id" },
                unique: true,
                filter: "kind = 'plant' AND status IN ('queued', 'running', 'waiting_for_ai', 'paused_cap')");

            migrationBuilder.CreateIndex(
                name: "IX_ai_usage_events_user_id_at",
                table: "ai_usage_events",
                columns: new[] { "user_id", "at" });

            migrationBuilder.CreateIndex(
                name: "IX_ai_runs_one_active_population_run",
                table: "ai_runs",
                columns: new[] { "project_id", "population_id" },
                unique: true,
                filter: "kind IN ('propose', 'score') AND status IN ('queued', 'running', 'waiting_for_ai', 'paused_cap')");

            migrationBuilder.CreateIndex(
                name: "IX_ai_runs_project_id_population_id_queued_at",
                table: "ai_runs",
                columns: new[] { "project_id", "population_id", "queued_at" },
                descending: new[] { false, false, true });

            migrationBuilder.CreateIndex(
                name: "IX_ai_runs_status_queued_at",
                table: "ai_runs",
                columns: new[] { "status", "queued_at" });

            migrationBuilder.CreateIndex(
                name: "IX_ai_runs_user_id_status",
                table: "ai_runs",
                columns: new[] { "user_id", "status" });

            migrationBuilder.AddForeignKey(
                name: "FK_plant_observations_ai_runs_ai_run_id",
                table: "plant_observations",
                column: "ai_run_id",
                principalTable: "ai_runs",
                principalColumn: "id",
                onDelete: ReferentialAction.SetNull);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_plant_observations_ai_runs_ai_run_id",
                table: "plant_observations");

            migrationBuilder.DropTable(
                name: "ai_run_items");

            migrationBuilder.DropTable(
                name: "ai_usage_events");

            migrationBuilder.DropTable(
                name: "ai_runs");

            migrationBuilder.DropIndex(
                name: "IX_plant_observations_ai_run_id",
                table: "plant_observations");

            migrationBuilder.DropCheckConstraint(
                name: "CK_plant_observations_ai_confidence",
                table: "plant_observations");

            migrationBuilder.DropCheckConstraint(
                name: "CK_plant_observations_ai_reason_length",
                table: "plant_observations");

            migrationBuilder.DropCheckConstraint(
                name: "CK_plant_observations_ai_unconfirmed_confidence",
                table: "plant_observations");

            migrationBuilder.DropColumn(
                name: "ai_confidence",
                table: "plant_observations");

            migrationBuilder.DropColumn(
                name: "ai_reason",
                table: "plant_observations");

            migrationBuilder.DropColumn(
                name: "ai_run_id",
                table: "plant_observations");

            migrationBuilder.DropColumn(
                name: "confirmed_at",
                table: "plant_observations");
        }
    }
}
