using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options)
    {
    }

    public DbSet<User> Users => Set<User>();
    public DbSet<Project> Projects => Set<Project>();
    public DbSet<ProjectItem> ProjectItems => Set<ProjectItem>();
    public DbSet<SiteContent> SiteContents => Set<SiteContent>();
    public DbSet<GalleryImage> GalleryImages => Set<GalleryImage>();
    public DbSet<NewsPost> NewsPosts => Set<NewsPost>();
    public DbSet<Field> Fields => Set<Field>();
    public DbSet<VegetableVariety> VegetableVarieties => Set<VegetableVariety>();
    public DbSet<Worker> Workers => Set<Worker>();
    public DbSet<FieldWorkLog> FieldWorkLogs => Set<FieldWorkLog>();
    public DbSet<Line> Lines => Set<Line>();
    public DbSet<Population> Populations => Set<Population>();
    public DbSet<LineOrigin> LineOrigins => Set<LineOrigin>();
    public DbSet<TraitDefinition> TraitDefinitions => Set<TraitDefinition>();
    public DbSet<TraitOption> TraitOptions => Set<TraitOption>();
    public DbSet<PlantObservation> PlantObservations => Set<PlantObservation>();

    // Every DateTime is a UTC wall-clock value or a calendar date, stored
    // without a zone (the server never converts between zones). Reads come
    // back as Kind Unspecified, so the JSON the client sees has no offset.
    // Npgsql refuses to write a Kind=Utc value (DateTime.UtcNow) to a
    // timestamp-without-zone column, hence the converter on the way in.
    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        // The in-memory provider (unit tests) stores the CLR value as is.
        if (!Database.IsNpgsql()) return;

        configurationBuilder.Properties<DateTime>()
            .HaveColumnType("timestamp without time zone")
            .HaveConversion<UnspecifiedKindDateTimeConverter>();
    }

    private sealed class UnspecifiedKindDateTimeConverter : ValueConverter<DateTime, DateTime>
    {
        public UnspecifiedKindDateTimeConverter()
            : base(v => DateTime.SpecifyKind(v, DateTimeKind.Unspecified), v => v)
        {
        }
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // citext keeps the case-insensitive comparison the unique indexes,
        // login and LIKE search rely on (a plain text column is case-sensitive).
        modelBuilder.HasPostgresExtension("citext");
        modelBuilder.Entity<User>().Property(u => u.Email).HasColumnType("citext");
        modelBuilder.Entity<User>().HasIndex(u => u.Email).IsUnique();

        // EF's default for self-referencing FKs is Restrict (it won't guess
        // a cascade path). We want deleting a large field to take its
        // sub-fields with it, so set that explicitly.
        modelBuilder.Entity<Field>()
            .HasOne(f => f.Parent)
            .WithMany(f => f.Children)
            .HasForeignKey(f => f.ParentFieldId)
            .OnDelete(DeleteBehavior.Cascade);

        // A field's work logs have no meaning once the field itself is
        // gone, so they cascade away with it - but a worker with existing
        // logged hours can't be deleted out from under them (Restrict),
        // preserving historical labor records.
        modelBuilder.Entity<FieldWorkLog>()
            .HasOne(l => l.Field)
            .WithMany()
            .HasForeignKey(l => l.FieldId)
            .OnDelete(DeleteBehavior.Cascade);

        modelBuilder.Entity<FieldWorkLog>()
            .HasOne(l => l.Worker)
            .WithMany()
            .HasForeignKey(l => l.WorkerId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<FieldWorkLog>().Property(l => l.Note).HasMaxLength(500);

        // Home summary (GET /api/home/{userId}): the "my projects, newest
        // first" list, and the "latest N" feeds per project.
        modelBuilder.Entity<Project>().HasIndex(p => new { p.UserId, p.LastUpdate });
        modelBuilder.Entity<Field>().HasIndex(f => f.ProjectId);
        // The plain FieldId index stays declared: EF would otherwise drop it as
        // redundant next to the composite, and existing indexes are not dropped.
        modelBuilder.Entity<FieldWorkLog>().HasIndex(l => l.FieldId);
        modelBuilder.Entity<FieldWorkLog>().HasIndex(l => new { l.FieldId, l.WorkDate });

        ConfigureBreeding(modelBuilder);
        ConfigureTraits(modelBuilder);
    }

    // Lines, populations, plants. Everything inside a project's tree cascades
    // from the project (a RESTRICT in the middle would make the database reject a
    // project delete with a foreign key violation); plant- and line-level safety lives in
    // the services, not in RESTRICT foreign keys.
    private static void ConfigureBreeding(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Line>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(l => l.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(l => l.Successor).WithMany().HasForeignKey(l => l.SuccessorLineId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(l => new { l.ProjectId, l.Name }).IsUnique();
            e.HasIndex(l => new { l.ProjectId, l.Code }).IsUnique();
            e.HasIndex(l => l.SuccessorLineId);
            e.Property(l => l.NextSeq).HasDefaultValue(1).IsConcurrencyToken();
            e.Property(l => l.IsFounders).HasDefaultValue(false);
            e.Property(l => l.IsStable).HasDefaultValue(false);
            e.Property(l => l.Name).HasColumnType("citext");
            e.Property(l => l.Code).HasColumnType("citext");
            // citext ignores maxLength, so the caps are check constraints.
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_lines_name_length", "char_length(name) <= 100");
                t.HasCheckConstraint("CK_lines_code_length", "char_length(code) <= 6");
            });
        });

        modelBuilder.Entity<Population>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(p => p.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(p => p.Line).WithMany(l => l.Populations).HasForeignKey(p => p.LineId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(p => p.Field).WithMany().HasForeignKey(p => p.FieldId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(p => p.ProjectId);
            e.HasIndex(p => new { p.ProjectId, p.CreatedAt });
            e.HasIndex(p => new { p.LineId, p.Kind, p.Generation, p.Season, p.Year, p.FieldId }).IsUnique();
            e.HasIndex(p => p.FieldId);
        });

        modelBuilder.Entity<LineOrigin>(e =>
        {
            e.HasOne(o => o.Line).WithMany(l => l.Origins).HasForeignKey(o => o.LineId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(o => o.SourceLine).WithMany().HasForeignKey(o => o.SourceLineId).OnDelete(DeleteBehavior.SetNull);
            e.HasIndex(o => o.LineId);
            e.HasIndex(o => o.SourceLineId);
        });

        modelBuilder.Entity<ProjectItem>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(i => i.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(i => i.Population).WithMany().HasForeignKey(i => i.PopulationId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<ProjectItem>().WithMany().HasForeignKey(i => i.MotherPlantId).OnDelete(DeleteBehavior.SetNull);
            e.HasOne<ProjectItem>().WithMany().HasForeignKey(i => i.FatherPlantId).OnDelete(DeleteBehavior.SetNull);
            // The target of plant_observations' composite foreign key, which ties an
            // observation's plant to the observation's project.
            e.HasAlternateKey(i => new { i.ProjectId, i.PlantId });
            e.HasIndex(i => new { i.ProjectId, i.Tag }).IsUnique();
            e.HasIndex(i => new { i.ProjectId, i.CreatedAt });
            e.HasIndex(i => i.PopulationId);
            e.HasIndex(i => i.MotherPlantId);
            e.HasIndex(i => i.FatherPlantId);
            e.Property(i => i.RowVersion).HasDefaultValue(1).IsConcurrencyToken();
            e.Property(i => i.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.Property(i => i.Tag).HasColumnType("citext");
            e.ToTable(t => t.HasCheckConstraint("CK_project_items_tag_length", "char_length(tag) <= 40"));
            e.Property(i => i.FruitColor).HasColumnType("citext");
            e.Property(i => i.FruitWeight).HasColumnType("citext");
            e.Property(i => i.SeedColor).HasColumnType("citext");
            e.Property(i => i.SeedWeight).HasColumnType("citext");
        });
    }

    // Trait definitions, their options and the observations. Everything
    // cascades from the project. An observation's plant and trait are tied to
    // the observation's own project by composite foreign keys, so a row can
    // never point across projects whatever a service does. An option that an
    // observation uses cannot be deleted on its own (NO ACTION, checked at the
    // end of the statement, so deleting the whole trait still cascades).
    private static void ConfigureTraits(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<TraitDefinition>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(t => t.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasAlternateKey(t => new { t.ProjectId, t.Id });
            e.HasIndex(t => new { t.ProjectId, t.Name }).IsUnique();
            e.Property(t => t.Name).HasColumnType("citext");
            e.Property(t => t.MinValue).HasPrecision(18, 6);
            e.Property(t => t.MaxValue).HasPrecision(18, 6);
            e.Property(t => t.DisplayOrder).HasDefaultValue(0);
            e.Property(t => t.IsArchived).HasDefaultValue(false);
            e.Property(t => t.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_trait_definitions_name_length", "char_length(name) <= 100");
                t.HasCheckConstraint("CK_trait_definitions_type", $"type IN ({SqlList(TraitTypes.All)})");
                t.HasCheckConstraint("CK_trait_definitions_direction", $"direction IS NULL OR direction IN ({SqlList(TraitDirections.All)})");
                t.HasCheckConstraint("CK_trait_definitions_number_only",
                    "type = 'number' OR (unit IS NULL AND min_value IS NULL AND max_value IS NULL)");
                t.HasCheckConstraint("CK_trait_definitions_min_max", "min_value IS NULL OR max_value IS NULL OR min_value <= max_value");
                t.HasCheckConstraint("CK_trait_definitions_direction_type",
                    "direction IS NULL OR type IN ('number', 'scale', 'boolean')");
            });
        });

        modelBuilder.Entity<TraitOption>(e =>
        {
            e.HasOne<TraitDefinition>().WithMany(t => t.Options).HasForeignKey(o => o.TraitId).OnDelete(DeleteBehavior.Cascade);
            e.HasAlternateKey(o => new { o.TraitId, o.Id });
            e.HasIndex(o => new { o.TraitId, o.Label }).IsUnique();
            e.HasIndex(o => new { o.TraitId, o.Position });
            e.Property(o => o.Label).HasColumnType("citext");
            e.ToTable(t => t.HasCheckConstraint("CK_trait_options_label_length", "char_length(label) <= 100"));
        });

        modelBuilder.Entity<PlantObservation>(e =>
        {
            e.HasOne<ProjectItem>().WithMany()
                .HasForeignKey(o => new { o.ProjectId, o.PlantId })
                .HasPrincipalKey(i => new { i.ProjectId, i.PlantId })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<TraitDefinition>().WithMany()
                .HasForeignKey(o => new { o.ProjectId, o.TraitId })
                .HasPrincipalKey(t => new { t.ProjectId, t.Id })
                .OnDelete(DeleteBehavior.Cascade);
            // MATCH SIMPLE: with no option the key is not checked; with one, the
            // option must belong to the observation's own trait.
            e.HasOne<TraitOption>().WithMany()
                .HasForeignKey(o => new { o.TraitId, o.OptionId })
                .HasPrincipalKey(x => new { x.TraitId, x.Id })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(o => new { o.PlantId, o.TraitId, o.ObservedOn, o.CreatedAt, o.Id })
                .IsDescending(false, false, true, true, true);
            e.HasIndex(o => o.TraitId);
            e.HasIndex(o => o.OptionId).HasFilter("option_id IS NOT NULL");
            e.Property(o => o.NumericValue).HasPrecision(18, 6);
            e.Property(o => o.Confirmed).HasDefaultValue(true);
            e.Property(o => o.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_plant_observations_one_value",
                    "num_nonnulls(numeric_value, text_value, bool_value, option_id) = 1");
                t.HasCheckConstraint("CK_plant_observations_text_length", "text_value IS NULL OR char_length(text_value) <= 500");
                t.HasCheckConstraint("CK_plant_observations_source", $"source IN ({SqlList(ObservationSources.All)})");
            });
        });
    }

    // 'a', 'b' for a CHECK ... IN list; the values are compile-time constants.
    private static string SqlList(IEnumerable<string> values) => string.Join(", ", values.Select(v => $"'{v}'"));
}
