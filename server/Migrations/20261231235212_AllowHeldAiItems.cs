using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AllowHeldAiItems : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_ai_run_items_status",
                table: "ai_run_items");

            migrationBuilder.AddCheckConstraint(
                name: "CK_ai_run_items_status",
                table: "ai_run_items",
                sql: "status IN ('pending', 'running', 'done', 'no_photos', 'failed', 'skipped_confirmed', 'cancelled', 'held')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // A held plant has no place in the older shape: it is cancelled (its run is cancelled or finished anyway).
            migrationBuilder.Sql("UPDATE ai_run_items SET status = 'cancelled' WHERE status = 'held'");

            migrationBuilder.DropCheckConstraint(
                name: "CK_ai_run_items_status",
                table: "ai_run_items");

            migrationBuilder.AddCheckConstraint(
                name: "CK_ai_run_items_status",
                table: "ai_run_items",
                sql: "status IN ('pending', 'running', 'done', 'no_photos', 'failed', 'skipped_confirmed', 'cancelled')");
        }
    }
}
