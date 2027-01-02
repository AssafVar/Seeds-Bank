using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;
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
    public DbSet<SelectionDecision> SelectionDecisions => Set<SelectionDecision>();
    public DbSet<PlantPhoto> PlantPhotos => Set<PlantPhoto>();
    public DbSet<StorageDeletion> StorageDeletions => Set<StorageDeletion>();
    public DbSet<Pollination> Pollinations => Set<Pollination>();
    public DbSet<SeedLot> SeedLots => Set<SeedLot>();
    public DbSet<Sowing> Sowings => Set<Sowing>();
    public DbSet<SowingItem> SowingItems => Set<SowingItem>();
    public DbSet<SowingPopulation> SowingPopulations => Set<SowingPopulation>();
    public DbSet<AiRun> AiRuns => Set<AiRun>();
    public DbSet<AiRunItem> AiRunItems => Set<AiRunItem>();
    public DbSet<AiUsageEvent> AiUsageEvents => Set<AiUsageEvent>();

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
        // The consent is all or nothing: a half-filled one never counts.
        modelBuilder.Entity<User>().ToTable(t => t.HasCheckConstraint("CK_users_ai_consent_all_or_none",
            "(ai_consent_at IS NULL AND ai_consent_version IS NULL AND ai_consent_notice IS NULL) " +
            "OR (ai_consent_at IS NOT NULL AND ai_consent_version IS NOT NULL AND ai_consent_notice IS NOT NULL)"));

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
        ConfigureSelection(modelBuilder);
        ConfigureSeeds(modelBuilder);
        ConfigurePhotos(modelBuilder);
        ConfigureSowings(modelBuilder);
        ConfigureAiRuns(modelBuilder);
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
            // The target of selection_decisions' composite foreign key, which
            // ties a decision's population to the decision's project.
            e.HasAlternateKey(p => new { p.ProjectId, p.Id });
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
            // Which sowing item made the plant (NO ACTION: undo deletes the plants first).
            e.HasOne<SowingItem>().WithMany()
                .HasForeignKey(i => new { i.ProjectId, i.SowingItemId })
                .HasPrincipalKey(s => new { s.ProjectId, s.Id })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(i => new { i.ProjectId, i.SowingItemId });
            // The target of plant_observations' composite foreign key, which ties an
            // observation's plant to the observation's project.
            e.HasAlternateKey(i => new { i.ProjectId, i.PlantId });
            // NOTE: the migration AddSelectionTargetsAndDecisions also adds the
            // unique key (project_id, plant_id, population_id) and a foreign key
            // from selection_decisions to it, so the database refuses a decision
            // for a plant that is not in that population. EF cannot model it as
            // an alternate key: a plant moves population (edit parents) and EF
            // makes every key property read-only after the first save. The
            // model leaves them out; the service deletes the plant's decisions
            // for the old population before it moves the plant.
            e.HasIndex(i => new { i.ProjectId, i.Tag }).IsUnique();
            e.HasIndex(i => new { i.ProjectId, i.CreatedAt });
            e.HasIndex(i => i.PopulationId);
            e.HasIndex(i => i.MotherPlantId);
            e.HasIndex(i => i.FatherPlantId);
            e.Property(i => i.RowVersion).HasDefaultValue(1).IsConcurrencyToken();
            e.Property(i => i.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.Property(i => i.Tag).HasColumnType("citext");
            e.ToTable(t => t.HasCheckConstraint("CK_project_items_tag_length", "char_length(tag) <= 40"));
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
            e.Property(t => t.Weight).HasDefaultValue((short)0);
            e.Property(t => t.AiSuggest).HasDefaultValue(false);
            e.Property(t => t.AiLessReliable).HasDefaultValue(false);
            e.Property(t => t.CutMin).HasPrecision(18, 6);
            e.Property(t => t.CutMax).HasPrecision(18, 6);
            // desired_option_id and cut_option_id must be this trait's own
            // options. The migration adds the composite foreign keys (id,
            // desired_option_id) and (id, cut_option_id) to trait_options
            // (trait_id, id), MATCH SIMPLE, NO ACTION (an option that is a
            // target cannot be deleted on its own; the service answers 409
            // first; deleting the whole trait still works). They are not in the
            // EF model: EF cannot map the entity's own primary key as part of
            // a foreign key (it drops the identity on id), so the migration
            // declares them by hand and the service checks the same rule.
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_trait_definitions_weight", "weight BETWEEN 0 AND 5");
                t.HasCheckConstraint("CK_trait_definitions_cut_min_max", "cut_min IS NULL OR cut_max IS NULL OR cut_min <= cut_max");
                // Each target column only for the type(s) it means something for;
                // a text trait never takes part, so no weight either.
                t.HasCheckConstraint("CK_trait_definitions_weight_type", "type <> 'text' OR weight = 0");
                t.HasCheckConstraint("CK_trait_definitions_desired_option", "desired_option_id IS NULL OR type = 'category'");
                t.HasCheckConstraint("CK_trait_definitions_cut_number", "(cut_min IS NULL AND cut_max IS NULL) OR type = 'number'");
                t.HasCheckConstraint("CK_trait_definitions_cut_option", "cut_option_id IS NULL OR type IN ('scale', 'category')");
                t.HasCheckConstraint("CK_trait_definitions_cut_bool", "cut_bool IS NULL OR type = 'boolean'");
                t.HasCheckConstraint("CK_trait_definitions_name_length", "char_length(name) <= 100");
                t.HasCheckConstraint("CK_trait_definitions_type", $"type IN ({SqlList(TraitTypes.All)})");
                t.HasCheckConstraint("CK_trait_definitions_direction", $"direction IS NULL OR direction IN ({SqlList(TraitDirections.All)})");
                t.HasCheckConstraint("CK_trait_definitions_number_only",
                    "type = 'number' OR (unit IS NULL AND min_value IS NULL AND max_value IS NULL)");
                t.HasCheckConstraint("CK_trait_definitions_min_max", "min_value IS NULL OR max_value IS NULL OR min_value <= max_value");
                t.HasCheckConstraint("CK_trait_definitions_ai_suggest_type", "ai_suggest = false OR type IN ('scale', 'category', 'boolean')");
                t.HasCheckConstraint("CK_trait_definitions_ai_how_to_judge_length", "ai_how_to_judge IS NULL OR char_length(ai_how_to_judge) <= 300");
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
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_trait_options_label_length", "char_length(label) <= 100");
                t.HasCheckConstraint("CK_trait_options_ai_note_length", "ai_note IS NULL OR char_length(ai_note) <= 300");
            });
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
            e.HasIndex(o => new { o.ProjectId, o.ClientId }).IsUnique().HasFilter("client_id IS NOT NULL");
            e.Property(o => o.NumericValue).HasPrecision(18, 6);
            e.Property(o => o.Confirmed).HasDefaultValue(true);
            e.Property(o => o.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            // The run that wrote an AI suggestion; deleting the run keeps the observation (the column is cleared).
            e.HasOne<AiRun>().WithMany().HasForeignKey(o => o.AiRunId).OnDelete(DeleteBehavior.SetNull);
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_plant_observations_ai_confidence", "ai_confidence IS NULL OR ai_confidence IN ('low', 'medium', 'high')");
                t.HasCheckConstraint("CK_plant_observations_ai_reason_length", "ai_reason IS NULL OR char_length(ai_reason) <= 300");
                // An AI suggestion nobody confirmed always carries the model's confidence; once confirmed the AI
                // metadata is cleared.
                t.HasCheckConstraint("CK_plant_observations_ai_unconfirmed_confidence",
                    "source <> 'ai_suggested' OR confirmed OR ai_confidence IS NOT NULL");
                t.HasCheckConstraint("CK_plant_observations_one_value",
                    "num_nonnulls(numeric_value, text_value, bool_value, option_id) = 1");
                t.HasCheckConstraint("CK_plant_observations_text_length", "text_value IS NULL OR char_length(text_value) <= 500");
                t.HasCheckConstraint("CK_plant_observations_source", $"source IN ({SqlList(ObservationSources.All)})");
            });
        });
    }

    // AI runs (step 9): a queue in the database. A run belongs to a project (and a population, for the later
    // population runs) and to the user who started it; its items are plants of the same project.
    private static void ConfigureAiRuns(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<AiRun>(e =>
        {
            e.HasKey(r => r.Id);
            e.Property(r => r.Id).ValueGeneratedNever();
            e.HasOne<Project>().WithMany().HasForeignKey(r => r.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<User>().WithMany().HasForeignKey(r => r.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Population>().WithMany()
                .HasForeignKey(r => new { r.ProjectId, r.PopulationId })
                .HasPrincipalKey(p => new { p.ProjectId, p.Id })
                .OnDelete(DeleteBehavior.Cascade);
            // Lets an item point at (run, project): an item can never name a plant of another project than its run.
            e.HasAlternateKey(r => new { r.Id, r.ProjectId });
            e.Property(r => r.TraitIdsJson).HasColumnType("jsonb");
            e.Property(r => r.ProposalJson).HasColumnType("jsonb");
            e.Property(r => r.CancelRequested).HasDefaultValue(false);
            e.Property(r => r.NotifyEmail).HasDefaultValue(false);
            e.Property(r => r.SynthesisAttempts).HasDefaultValue((short)0);
            e.HasIndex(r => new { r.Status, r.QueuedAt });
            e.HasIndex(r => new { r.UserId, r.Status });
            // The worker looks for emails to send on every step: only the runs that still owe one are in here.
            e.HasIndex(r => r.FinishedAt).HasDatabaseName("IX_ai_runs_email_due").HasFilter("notify_email AND notified_at IS NULL");
            e.HasIndex(r => new { r.ProjectId, r.PopulationId, r.QueuedAt }).IsDescending(false, false, true);
            // One active population run at a time (a plant run is exempt).
            e.HasIndex(r => new { r.ProjectId, r.PopulationId }).IsUnique()
                .HasDatabaseName("IX_ai_runs_one_active_population_run")
                .HasFilter("kind IN ('propose', 'score') AND status IN ('queued', 'running', 'waiting_for_ai', 'paused_cap')");
            // And one active run per plant for the single-plant kind.
            e.HasIndex(r => new { r.ProjectId, r.PlantId }).IsUnique()
                .HasDatabaseName("IX_ai_runs_one_active_plant_run")
                .HasFilter("kind = 'plant' AND status IN ('queued', 'running', 'waiting_for_ai', 'paused_cap')");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_ai_runs_kind", $"kind IN ({SqlList(AiRunKinds.All)})");
                t.HasCheckConstraint("CK_ai_runs_status", $"status IN ({SqlList(AiRunStatuses.All)})");
                t.HasCheckConstraint("CK_ai_runs_counts", "total_items >= 0 AND done_items >= 0 AND failed_items >= 0 AND skipped_items >= 0");
            });
        });

        modelBuilder.Entity<AiUsageEvent>(e =>
        {
            e.HasOne<User>().WithMany().HasForeignKey(u => u.UserId).OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(u => new { u.UserId, u.At });
        });
        modelBuilder.Entity<AiRunItem>(e =>
        {
            e.HasKey(i => i.Id);
            e.HasOne<AiRun>().WithMany()
                .HasForeignKey(i => new { i.RunId, i.ProjectId })
                .HasPrincipalKey(r => new { r.Id, r.ProjectId })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<ProjectItem>().WithMany()
                .HasForeignKey(i => new { i.ProjectId, i.PlantId })
                .HasPrincipalKey(p => new { p.ProjectId, p.PlantId })
                .OnDelete(DeleteBehavior.Cascade);
            e.Property(i => i.Attempts).HasDefaultValue((short)0);
            e.Property(i => i.Description).HasMaxLength(AiRunItem.MaxDescriptionLength);
            e.HasIndex(i => new { i.RunId, i.PlantId }).IsUnique();
            e.HasIndex(i => new { i.Status, i.RunId });
            e.HasIndex(i => i.FinishedAt).HasDatabaseName("IX_ai_run_items_finished_at_counted").HasFilter("status IN ('done', 'failed')");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_ai_run_items_status", $"status IN ({SqlList(AiItemStatuses.All)})");
            });
        });
    }

    // Selection decisions: one per plant and population, cascading from the
    // project, the plant and the population. The composite keys tie the population
    // to the decision's project (here) and the plant to the decision's project
    // and population (in the migration), so a row can never point across
    // projects or at a plant that is not in the population, whatever a service does.
    private static void ConfigureSelection(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<SelectionDecision>(e =>
        {
            // The plant's foreign key (project_id, plant_id, population_id) to
            // project_items is declared in the migration (see ProjectItem).
            e.HasIndex(d => new { d.ProjectId, d.PlantId });
            e.HasOne<Population>().WithMany()
                .HasForeignKey(d => new { d.ProjectId, d.PopulationId })
                .HasPrincipalKey(p => new { p.ProjectId, p.Id })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasIndex(d => new { d.ProjectId, d.PopulationId, d.PlantId }).IsUnique();
            e.HasIndex(d => new { d.ProjectId, d.PopulationId, d.Decision });
            e.Property(d => d.DecidedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_selection_decisions_decision", $"decision IN ({SqlList(Models.SelectionDecisions.All)})");
                t.HasCheckConstraint("CK_selection_decisions_note_length", "note IS NULL OR char_length(note) <= 500");
            });
        });
    }

    // Plant photos. The key is (project, photo): the client chooses the photo id,
    // so it is only unique inside its own project and another user's id can
    // neither collide with nor reveal it. The composite keys tie the plant and
    // the trait to the photo's own project. A plant's delete cascades to its
    // photos; a trait's delete only clears trait_id: the migration declares
    // ON DELETE SET NULL (trait_id) by hand (EF cannot model a column list), so
    // the model says NoAction and TraitService clears it for the in-memory provider.
    private static void ConfigurePhotos(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<PlantPhoto>(e =>
        {
            e.HasKey(p => new { p.ProjectId, p.PhotoId });
            e.HasOne<Project>().WithMany().HasForeignKey(p => p.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<ProjectItem>().WithMany()
                .HasForeignKey(p => new { p.ProjectId, p.PlantId })
                .HasPrincipalKey(i => new { i.ProjectId, i.PlantId })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<TraitDefinition>().WithMany()
                .HasForeignKey(p => new { p.ProjectId, p.TraitId })
                .HasPrincipalKey(t => new { t.ProjectId, t.Id })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(p => new { p.ProjectId, p.PlantId, p.CreatedAt, p.PhotoId });
            e.HasIndex(p => p.ObjectKey).IsUnique();
            e.Property(p => p.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_plant_photos_caption_length", "caption IS NULL OR char_length(caption) <= 200");
                t.HasCheckConstraint("CK_plant_photos_size", "width > 0 AND height > 0 AND bytes > 0");
            });
        });

        // The storage outbox. A trigger on plant_photos fills it (see the AddStorageDeletionOutbox migration).
        modelBuilder.Entity<StorageDeletion>(e =>
        {
            e.HasKey(d => d.Id);
            e.Property(d => d.Attempts).HasDefaultValue(0);
            e.Property(d => d.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.Property(d => d.NextAttemptAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.HasIndex(d => d.NextAttemptAt);
            e.HasIndex(d => d.ObjectKey);
        });
    }

    // Pollinations and seed lots. Everything cascades from the project, but a
    // lot never cascades from its pollination (NO ACTION): the services delete
    // lots explicitly, under a lock, so a lot can never vanish silently. A
    // pollination's parents are tied to its own project by composite foreign
    // keys to project_items (NO ACTION, MATCH SIMPLE: a removed parent has a
    // null id and is not checked). A plant delete must therefore null the id
    // first; PlantService.DeleteAsync does it in the same save.
    private static void ConfigureSeeds(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Pollination>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(p => p.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne<ProjectItem>().WithMany()
                .HasForeignKey(p => new { p.ProjectId, p.MotherPlantId })
                .HasPrincipalKey(i => new { i.ProjectId, i.PlantId })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasOne<ProjectItem>().WithMany()
                .HasForeignKey(p => new { p.ProjectId, p.FatherPlantId })
                .HasPrincipalKey(i => new { i.ProjectId, i.PlantId })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasAlternateKey(p => new { p.ProjectId, p.Id });
            e.HasIndex(p => new { p.ProjectId, p.MotherPlantId });
            e.HasIndex(p => new { p.ProjectId, p.FatherPlantId });
            e.HasIndex(p => new { p.ProjectId, p.PollinatedOn, p.Id }).IsDescending(false, true, true);
            e.HasIndex(p => new { p.ProjectId, p.BatchId });
            e.Property(p => p.RowVersion).HasDefaultValue(1).IsConcurrencyToken();
            e.Property(p => p.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_pollinations_self_same_parent", "NOT is_self OR mother_plant_id IS NOT DISTINCT FROM father_plant_id");
                t.HasCheckConstraint("CK_pollinations_mother", "(mother_plant_id IS NOT NULL) <> (mother_removed_tag IS NOT NULL)");
                t.HasCheckConstraint("CK_pollinations_father", "(father_plant_id IS NOT NULL) <> (father_removed_tag IS NOT NULL)");
                t.HasCheckConstraint("CK_pollinations_note_length", "note IS NULL OR char_length(note) <= 500");
            });
        });

        modelBuilder.Entity<SeedLot>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(l => l.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(l => l.Pollination).WithMany(p => p.Lots)
                .HasForeignKey(l => new { l.ProjectId, l.PollinationId })
                .HasPrincipalKey(p => new { p.ProjectId, p.Id })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasAlternateKey(l => new { l.ProjectId, l.Id });
            e.HasIndex(l => new { l.ProjectId, l.PollinationId });
            e.HasIndex(l => new { l.ProjectId, l.HarvestedOn, l.Id })
                .IsDescending(false, true, true)
                .HasNullSortOrder(NullSortOrder.NullsLast, NullSortOrder.NullsLast, NullSortOrder.NullsLast);
            e.HasIndex(l => new { l.ProjectId, l.CreatedAt, l.Id });
            e.Property(l => l.RowVersion).HasDefaultValue(1).IsConcurrencyToken();
            e.Property(l => l.SownCount).HasDefaultValue(0);
            e.Property(l => l.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.Property(l => l.StorageLocation).HasColumnType("citext");
            e.ToTable(t =>
            {
                t.HasCheckConstraint("CK_seed_lots_seed_count", "seed_count IS NULL OR seed_count BETWEEN 0 AND 100000");
                t.HasCheckConstraint("CK_seed_lots_sown_count", "sown_count >= 0");
                t.HasCheckConstraint("CK_seed_lots_sown_within_count",
                    "(seed_count IS NULL AND sown_count = 0) OR (seed_count IS NOT NULL AND sown_count <= seed_count)");
                t.HasCheckConstraint("CK_seed_lots_storage_length", "storage_location IS NULL OR char_length(storage_location) <= 100");
                t.HasCheckConstraint("CK_seed_lots_note_length", "note IS NULL OR char_length(note) <= 500");
            });
        });
    }

    // Sowings. Every table carries project_id and every foreign key between
    // them is composite with it, so a row can never point into another
    // project. Plants and lots reference sowing rows with NO ACTION: a sown lot
    // cannot be deleted, and a sowing's plants are removed by undo, under lock.
    private static void ConfigureSowings(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Sowing>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(s => s.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasAlternateKey(s => new { s.ProjectId, s.Id });
            e.HasIndex(s => new { s.ProjectId, s.ClientRequestId }).IsUnique();
            e.HasIndex(s => new { s.ProjectId, s.CreatedAt, s.Id });
            e.Property(s => s.CreatedAt).HasDefaultValueSql("now() at time zone 'utc'");
            e.ToTable(t => t.HasCheckConstraint("CK_sowings_total", "total BETWEEN 1 AND 1000"));
        });

        modelBuilder.Entity<SowingItem>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(i => i.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(i => i.Sowing).WithMany(s => s.Items)
                .HasForeignKey(i => new { i.ProjectId, i.SowingId })
                .HasPrincipalKey(s => new { s.ProjectId, s.Id })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<SeedLot>().WithMany()
                .HasForeignKey(i => new { i.ProjectId, i.LotId })
                .HasPrincipalKey(l => new { l.ProjectId, l.Id })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasAlternateKey(i => new { i.ProjectId, i.Id });
            e.HasIndex(i => new { i.SowingId, i.LotId }).IsUnique();
            e.HasIndex(i => new { i.ProjectId, i.LotId });
            e.ToTable(t => t.HasCheckConstraint("CK_sowing_items_quantity", "quantity BETWEEN 1 AND 1000"));
        });

        modelBuilder.Entity<SowingPopulation>(e =>
        {
            e.HasOne<Project>().WithMany().HasForeignKey(p => p.ProjectId).OnDelete(DeleteBehavior.Cascade);
            e.HasOne(p => p.Sowing).WithMany(s => s.Populations)
                .HasForeignKey(p => new { p.ProjectId, p.SowingId })
                .HasPrincipalKey(s => new { s.ProjectId, s.Id })
                .OnDelete(DeleteBehavior.Cascade);
            e.HasOne<Population>().WithMany()
                .HasForeignKey(p => new { p.ProjectId, p.PopulationId })
                .HasPrincipalKey(p => new { p.ProjectId, p.Id })
                .OnDelete(DeleteBehavior.NoAction);
            e.HasIndex(p => new { p.SowingId, p.PopulationId }).IsUnique();
            e.HasIndex(p => new { p.ProjectId, p.PopulationId });
        });
    }

    // 'a', 'b' for a CHECK ... IN list; the values are compile-time constants.
    private static string SqlList(IEnumerable<string> values) => string.Join(", ", values.Select(v => $"'{v}'"));
}
