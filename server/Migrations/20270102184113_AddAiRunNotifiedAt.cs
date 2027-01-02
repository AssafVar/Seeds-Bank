using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddAiRunNotifiedAt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "notified_at",
                table: "ai_runs",
                type: "timestamp without time zone",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_ai_runs_email_due",
                table: "ai_runs",
                column: "finished_at",
                filter: "notify_email AND notified_at IS NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_ai_runs_email_due",
                table: "ai_runs");

            migrationBuilder.DropColumn(
                name: "notified_at",
                table: "ai_runs");
        }
    }
}
