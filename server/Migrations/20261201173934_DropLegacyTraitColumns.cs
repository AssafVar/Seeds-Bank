using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class DropLegacyTraitColumns : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "fruit_color",
                table: "project_items");

            migrationBuilder.DropColumn(
                name: "fruit_weight",
                table: "project_items");

            migrationBuilder.DropColumn(
                name: "seed_color",
                table: "project_items");

            migrationBuilder.DropColumn(
                name: "seed_weight",
                table: "project_items");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "fruit_color",
                table: "project_items",
                type: "citext",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "fruit_weight",
                table: "project_items",
                type: "citext",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "seed_color",
                table: "project_items",
                type: "citext",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "seed_weight",
                table: "project_items",
                type: "citext",
                nullable: true);
        }
    }
}
