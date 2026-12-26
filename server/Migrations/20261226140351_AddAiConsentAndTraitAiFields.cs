using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace SeedsBank.Server.Migrations
{
    /// <inheritdoc />
    public partial class AddAiConsentAndTraitAiFields : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "ai_consent_at",
                table: "users",
                type: "timestamp without time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ai_consent_notice",
                table: "users",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<short>(
                name: "ai_consent_version",
                table: "users",
                type: "smallint",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ai_note",
                table: "trait_options",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ai_how_to_judge",
                table: "trait_definitions",
                type: "character varying(300)",
                maxLength: 300,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "ai_less_reliable",
                table: "trait_definitions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "ai_suggest",
                table: "trait_definitions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddCheckConstraint(
                name: "CK_users_ai_consent_all_or_none",
                table: "users",
                sql: "(ai_consent_at IS NULL AND ai_consent_version IS NULL AND ai_consent_notice IS NULL) OR (ai_consent_at IS NOT NULL AND ai_consent_version IS NOT NULL AND ai_consent_notice IS NOT NULL)");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_options_ai_note_length",
                table: "trait_options",
                sql: "ai_note IS NULL OR char_length(ai_note) <= 300");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_ai_how_to_judge_length",
                table: "trait_definitions",
                sql: "ai_how_to_judge IS NULL OR char_length(ai_how_to_judge) <= 300");

            migrationBuilder.AddCheckConstraint(
                name: "CK_trait_definitions_ai_suggest_type",
                table: "trait_definitions",
                sql: "ai_suggest = false OR type IN ('scale', 'category', 'boolean')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "CK_users_ai_consent_all_or_none",
                table: "users");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_options_ai_note_length",
                table: "trait_options");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_ai_how_to_judge_length",
                table: "trait_definitions");

            migrationBuilder.DropCheckConstraint(
                name: "CK_trait_definitions_ai_suggest_type",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "ai_consent_at",
                table: "users");

            migrationBuilder.DropColumn(
                name: "ai_consent_notice",
                table: "users");

            migrationBuilder.DropColumn(
                name: "ai_consent_version",
                table: "users");

            migrationBuilder.DropColumn(
                name: "ai_note",
                table: "trait_options");

            migrationBuilder.DropColumn(
                name: "ai_how_to_judge",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "ai_less_reliable",
                table: "trait_definitions");

            migrationBuilder.DropColumn(
                name: "ai_suggest",
                table: "trait_definitions");
        }
    }
}
