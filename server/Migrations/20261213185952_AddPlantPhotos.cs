using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddPlantPhotos : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "plant_photos",
                columns: table => new
                {
                    project_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    photo_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plant_id = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    trait_id = table.Column<int>(type: "integer", nullable: true),
                    taken_on = table.Column<DateOnly>(type: "date", nullable: false),
                    caption = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: true),
                    object_key = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    thumb_key = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    width = table.Column<int>(type: "integer", nullable: false),
                    height = table.Column<int>(type: "integer", nullable: false),
                    bytes = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp without time zone", nullable: false, defaultValueSql: "now() at time zone 'utc'")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_plant_photos", x => new { x.project_id, x.photo_id });
                    table.CheckConstraint("CK_plant_photos_caption_length", "caption IS NULL OR char_length(caption) <= 200");
                    table.CheckConstraint("CK_plant_photos_size", "width > 0 AND height > 0 AND bytes > 0");
                    table.ForeignKey(
                        name: "FK_plant_photos_project_items_project_id_plant_id",
                        columns: x => new { x.project_id, x.plant_id },
                        principalTable: "project_items",
                        principalColumns: new[] { "project_id", "plant_id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_plant_photos_projects_project_id",
                        column: x => x.project_id,
                        principalTable: "projects",
                        principalColumn: "project_id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_plant_photos_object_key",
                table: "plant_photos",
                column: "object_key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_plant_photos_project_id_plant_id_created_at_photo_id",
                table: "plant_photos",
                columns: new[] { "project_id", "plant_id", "created_at", "photo_id" });

            migrationBuilder.CreateIndex(
                name: "IX_plant_photos_project_id_trait_id",
                table: "plant_photos",
                columns: new[] { "project_id", "trait_id" });

            // A photo may name the trait it shows, in its own project. Deleting the trait must keep
            // the photo and clear only the link. EF cannot say ON DELETE SET NULL (trait_id) (a column
            // list: PostgreSQL 15 and later; a plain SET NULL would also null project_id, which is part of
            // the key and NOT NULL), so the key is written by hand. MATCH SIMPLE: with no trait the key is
            // not checked.
            migrationBuilder.Sql(
                "ALTER TABLE plant_photos ADD CONSTRAINT \"FK_plant_photos_trait_definitions_project_id_trait_id\" " +
                "FOREIGN KEY (project_id, trait_id) REFERENCES trait_definitions (project_id, id) " +
                "ON DELETE SET NULL (trait_id);");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "plant_photos");
        }
    }
}
