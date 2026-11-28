using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddHomeSummaryIndexes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateIndex(
                name: "IX_projects_user_id_last_update",
                table: "projects",
                columns: new[] { "user_id", "last_update" });

            migrationBuilder.CreateIndex(
                name: "IX_project_items_project_id_created_at",
                table: "project_items",
                columns: new[] { "project_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "IX_populations_project_id_created_at",
                table: "populations",
                columns: new[] { "project_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "IX_fields_project_id",
                table: "fields",
                column: "project_id");

            migrationBuilder.CreateIndex(
                name: "IX_field_work_logs_field_id_work_date",
                table: "field_work_logs",
                columns: new[] { "field_id", "work_date" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_projects_user_id_last_update",
                table: "projects");

            migrationBuilder.DropIndex(
                name: "IX_project_items_project_id_created_at",
                table: "project_items");

            migrationBuilder.DropIndex(
                name: "IX_populations_project_id_created_at",
                table: "populations");

            migrationBuilder.DropIndex(
                name: "IX_fields_project_id",
                table: "fields");

            migrationBuilder.DropIndex(
                name: "IX_field_work_logs_field_id_work_date",
                table: "field_work_logs");
        }
    }
}
