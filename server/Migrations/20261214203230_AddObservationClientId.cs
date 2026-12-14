using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddObservationClientId : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "client_id",
                table: "plant_observations",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_plant_observations_project_id_client_id",
                table: "plant_observations",
                columns: new[] { "project_id", "client_id" },
                unique: true,
                filter: "client_id IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_plant_observations_project_id_client_id",
                table: "plant_observations");

            migrationBuilder.DropColumn(
                name: "client_id",
                table: "plant_observations");
        }
    }
}
