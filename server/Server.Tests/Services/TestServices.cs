using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Storage;

namespace SeedsBank.Server.Tests.Services;

// Builds the services the way Program.cs wires them, on one context.
public sealed class TestServices
{
    public TestServices(AppDbContext db, PedigreeOptions? options = null)
    {
        Db = db;
        Options = options ?? new PedigreeOptions();
        Lines = new LineService(db, Microsoft.Extensions.Options.Options.Create(Options));
        Storage = new FakeFileStorage();
        Plants = new PlantService(db, Lines, Microsoft.Extensions.Options.Options.Create(Options));
        Clock = new TestClock();
        Cleaner = new StorageCleaner(db, Storage, Microsoft.Extensions.Options.Options.Create(new StorageCleanupOptions()),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<StorageCleaner>.Instance, Clock);
        Images = new SkiaPlantImageProcessor(Microsoft.Extensions.Options.Options.Create(new PhotoOptions()));
        Photos = new PlantPhotoService(db, Storage, Images, Microsoft.Extensions.Options.Options.Create(Options),
            Microsoft.Extensions.Options.Options.Create(new PhotoOptions { UploadsEnabled = true }),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<PlantPhotoService>.Instance, new UserDecodeGate());
        Traits = new TraitService(db);
        Observations = new ObservationService(db);
        Bundles = new OfflineBundleService(db);
        Selection = new SelectionService(db);
        Groups = new GroupService(db);
        Pollinations = new PollinationService(db, Microsoft.Extensions.Options.Options.Create(Options));
        SeedLots = new SeedLotService(db, Microsoft.Extensions.Options.Options.Create(Options));
        Sowings = new SowingService(db, Microsoft.Extensions.Options.Options.Create(Options));
        Projects = new ProjectsService(db, Lines);
        Home = new HomeService(db);
        Fields = new FieldService(db);
        WorkLogs = new FieldWorkLogService(db);
        Board = new FieldBoardService(db);
    }

    public AppDbContext Db { get; }
    public PedigreeOptions Options { get; }
    public FakeFileStorage Storage { get; }
    public TestClock Clock { get; }
    public StorageCleaner Cleaner { get; }
    public LineService Lines { get; }
    public PlantService Plants { get; }
    public SkiaPlantImageProcessor Images { get; }
    public PlantPhotoService Photos { get; }
    public TraitService Traits { get; }
    public ObservationService Observations { get; }
    public OfflineBundleService Bundles { get; }
    public SelectionService Selection { get; }
    public GroupService Groups { get; }
    public PollinationService Pollinations { get; }
    public SeedLotService SeedLots { get; }
    public SowingService Sowings { get; }
    public ProjectsService Projects { get; }
    public HomeService Home { get; }
    public FieldService Fields { get; }
    public FieldWorkLogService WorkLogs { get; }
    public FieldBoardService Board { get; }

    public static TestServices Create(PedigreeOptions? options = null) => new(TestDbContextFactory.Create(), options);

    // A user with one project (and its Founders line).
    public async Task<string> ProjectAsync(string userId = "u1", string projectId = "p1")
    {
        await Projects.CreateProjectAsync(userId, new CreateProjectRequest { ProjectId = projectId, ProjectName = "Tomatoes", PlantType = "Vegetable" });
        return projectId;
    }

    public async Task<PlantDto> FounderAsync(string projectId, string? tag = null)
    {
        var result = await Plants.CreateAsync(projectId, new CreatePlantsRequest { Tag = tag });
        return result.Plants[0];
    }

    // A number or category/scale/boolean trait written straight to the
    // database, for tests that need observed values without the API round trip.
    public async Task<TraitDefinition> AddTraitAsync(string projectId, string name, string type, params string[] options)
    {
        var trait = new TraitDefinition { ProjectId = projectId, Name = name, Type = type };
        for (var i = 0; i < options.Length; i++) trait.Options.Add(new TraitOption { Label = options[i], Position = i + 1 });
        Db.TraitDefinitions.Add(trait);
        await Db.SaveChangesAsync();
        return trait;
    }

    // Records one value per plant: a double for a number trait, an option label
    // for a category or scale, a bool for a boolean, a string for a text trait.
    public async Task ScoreAsync(string projectId, IEnumerable<PlantDto> plants, TraitDefinition trait, object value, DateOnly? on = null)
    {
        foreach (var plant in plants)
        {
            var row = new PlantObservation
            {
                ProjectId = projectId, PlantId = plant.PlantId, TraitId = trait.Id,
                ObservedOn = on ?? new DateOnly(2026, 6, 1), Source = ObservationSources.Typed, Confirmed = true, CreatedAt = DateTime.UtcNow,
            };
            switch (value)
            {
                case double d: row.NumericValue = (decimal)d; break;
                case int i: row.NumericValue = i; break;
                case bool b: row.BoolValue = b; break;
                case string label when trait.Type == TraitTypes.Text: row.TextValue = label; break;
                case string label: row.OptionId = trait.Options.Single(o => o.Label == label).Id; break;
                default: throw new ArgumentException("Unsupported value", nameof(value));
            }
            Db.PlantObservations.Add(row);
        }
        await Db.SaveChangesAsync();
    }

    // A cross of two plants (new line when the parents are founders).
    public async Task<CreatePlantsResponse> CrossAsync(string projectId, PlantDto mother, PlantDto father, string? newLineName = null, int? lineId = null, int count = 1) =>
        await Plants.CreateAsync(projectId, new CreatePlantsRequest
        {
            MotherPlantId = mother.PlantId,
            FatherPlantId = father.PlantId,
            NewLineName = newLineName,
            LineId = lineId,
            Count = count,
        });

    // Marks plants kept in their population, then selfs them in one batch.
    public async Task KeepAsync(string projectId, int populationId, params PlantDto[] plants)
    {
        foreach (var plant in plants)
            await Selection.SetDecisionAsync(projectId, populationId, plant.PlantId, new SetDecisionRequest { Decision = "keep" });
    }

    public Task<SelfBatchResultDto> SelfAsync(string projectId, int populationId, IEnumerable<PlantDto> plants, Guid? batchId = null, bool repeat = false, DateOnly? on = null) =>
        Pollinations.SelfBatchAsync(projectId, new SelfBatchRequest
        {
            PlantIds = plants.Select(p => p.PlantId).ToList(),
            ClientBatchId = batchId ?? Guid.NewGuid(),
            ExpectKeepInPopulationId = populationId,
            AllowRepeat = repeat,
            PollinatedOn = on,
        });

    // One father onto many mothers; the mothers were kept in `populationId`.
    public Task<SelfBatchResultDto> CrossBatchAsync(string projectId, PlantDto father, IEnumerable<PlantDto> mothers, int populationId,
        bool reverse = false, bool repeat = false, Guid? batchId = null, DateOnly? on = null) =>
        Pollinations.CrossBatchAsync(projectId, new CrossBatchRequest
        {
            FatherPlantId = father.PlantId,
            MotherPlantIds = mothers.Select(p => p.PlantId).ToList(),
            AlsoReverse = reverse,
            AllowRepeat = repeat,
            ClientBatchId = batchId ?? Guid.NewGuid(),
            ExpectKeepInPopulationId = populationId,
            PollinatedOn = on,
        });

    // A sowing request for lots (id, quantity) into Spring 2027 with no field; a fresh request id.
    public static SowingRequest SowRequest(params (long Lot, int Quantity)[] items) => new()
    {
        ClientRequestId = Guid.NewGuid(),
        Season = "Spring",
        Year = 2027,
        Items = items.Select(i => new SowingItemRequest { LotId = i.Lot, Quantity = i.Quantity }).ToList(),
    };

    // Asserts the exception's code and returns it.
    public static async Task<PedigreeException> Rejects(Func<Task> action, string code, int? status = null)
    {
        var ex = await Assert.ThrowsAsync<PedigreeException>(action);
        Assert.Equal(code, ex.Code);
        if (status is not null) Assert.Equal(status, ex.StatusCode);
        return ex;
    }
}
