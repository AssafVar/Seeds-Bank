using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Data;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Photos;
using SeedsBank.Server.Tests.Services;

namespace SeedsBank.Server.Tests.Ai;

// A provider the test drives: records every call and answers from a handler (default: the fake client's answer).
public sealed class ScriptedAiClient : IAiVisionClient
{
    private readonly FakeAiVisionClient _fake = new();

    public List<AiCall> Calls { get; } = new();

    // Runs inside the call, so a test can play "while the model is thinking": withdraw consent, cancel, confirm a value.
    public Func<AiCall, int, Task<AiCallResult>>? Handler { get; set; }

    public async Task<AiCallResult> CallAsync(AiCall call, CancellationToken ct)
    {
        Calls.Add(call);
        if (Handler is { } handler) return await handler(call, Calls.Count);
        return await _fake.CallAsync(call, ct);
    }

    public Task<bool> IsReachableAsync(CancellationToken ct) => Task.FromResult(true);

    public static string Answer(AiCall call, Func<string, string?>? value = null, string confidence = "medium", string reason = "Looks right.")
    {
        var answer = new System.Text.Json.Nodes.JsonObject();
        foreach (var (key, def) in (System.Text.Json.Nodes.JsonObject)call.Schema["properties"]!)
        {
            var values = ((System.Text.Json.Nodes.JsonArray)def!["properties"]!["value"]!["enum"]!).Select(v => v!.GetValue<string>()).ToList();
            answer[key] = new System.Text.Json.Nodes.JsonObject
            {
                ["value"] = value?.Invoke(key) ?? values.First(v => v != AiPromptBuilder.CantTell),
                ["confidence"] = confidence,
                ["reason"] = reason,
            };
        }
        return answer.ToJsonString();
    }
}

// Collects every log line (message and formatted text) so a test can assert what was never logged.
public sealed class CapturingLoggerProvider : ILoggerProvider
{
    public List<string> Lines { get; } = new();
    public ILogger CreateLogger(string categoryName) => new Capture(this);
    public void Dispose() { }

    private sealed class Capture(CapturingLoggerProvider owner) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            lock (owner.Lines)
            {
                owner.Lines.Add(formatter(state, exception));
                if (exception is not null) owner.Lines.Add(exception.ToString());
            }
        }
    }
}

// One user ("u1", consented) with a project, a plant with photos, and two AI traits (Colour: category with notes,
// Ripe: boolean). The processor and the run service are built the way Program.cs wires them, on one context.
public sealed class AiWorld
{
    public const string User = "u1";
    public const string Project = "p1";

    public TestServices S { get; private init; } = null!;
    public AiOptions Options { get; private init; } = null!;
    public ScriptedAiClient Client { get; } = new();
    public ILoggerFactory Logs { get; private init; } = NullLoggerFactory.Instance;
    public AiConsentService Consent { get; private set; } = null!;
    public AiRunService Runs { get; private set; } = null!;
    public AiRunProcessor Processor { get; private set; } = null!;
    public PlantDto Plant { get; private set; } = null!;
    public TraitDefinition Colour { get; private set; } = null!;
    public TraitDefinition Ripe { get; private set; } = null!;
    public AppDbContext Db => S.Db;
    public TestClock Clock => S.Clock;

    // db: a Postgres context for the tests the in-memory provider cannot answer; the user and project are created in
    // the order the foreign keys need.
    public static async Task<AiWorld> NewAsync(Action<AiOptions>? tweak = null, bool consent = true, int photos = 1, ILoggerFactory? logs = null,
        AppDbContext? db = null, IAiVisionClient? client = null)
    {
        var options = new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435", Provider = AiOptions.ProviderOllama };
        tweak?.Invoke(options);
        var s = db is null ? TestServices.Create() : new TestServices(db);
        var w = new AiWorld { S = s, Options = options, Logs = logs ?? NullLoggerFactory.Instance };
        s.Db.Users.Add(new User { UserId = User, Email = "u1@example.com", Password = "x" });
        await s.Db.SaveChangesAsync();
        await s.ProjectAsync(User, Project);

        w.Consent = new AiConsentService(s.Db, Microsoft.Extensions.Options.Options.Create(options), s.Clock);
        w.Runs = new AiRunService(s.Db, Microsoft.Extensions.Options.Options.Create(options), w.Consent, s.Clock, s.Traits);
        w.Processor = new AiRunProcessor(s.Db, client ?? w.Client, s.Storage, s.Images, w.Consent,
            Microsoft.Extensions.Options.Options.Create(options), s.Clock, w.Logs.CreateLogger<AiRunProcessor>());
        if (consent) await w.Consent.SetAsync(User, true, AiHost.LocalConsentVersion, default);

        w.Plant = await s.FounderAsync(Project, "TAG-SECRET-1");
        w.Colour = await w.AiTraitAsync(Project, "Colour", TraitTypes.Category, [("Red", "ripe red"), ("Purple", "dusky, almost black")]);
        w.Ripe = await w.AiTraitAsync(Project, "Ripe", TraitTypes.Boolean, []);
        for (var i = 0; i < photos; i++) await w.AddPhotoAsync(w.Plant);
        return w;
    }

    // Another processor / run service / consent service over its own context (a second API instance or request).
    public AiRunProcessor ProcessorOn(AppDbContext db, IAiVisionClient client) =>
        new(db, client, S.Storage, S.Images, ConsentOn(db), Microsoft.Extensions.Options.Options.Create(Options), S.Clock, NullLogger<AiRunProcessor>.Instance);

    public AiConsentService ConsentOn(AppDbContext db) =>
        new(db, Microsoft.Extensions.Options.Options.Create(Options), S.Clock);

    public AiRunService RunsOn(AppDbContext db) =>
        new(db, Microsoft.Extensions.Options.Options.Create(Options), ConsentOn(db), S.Clock, new TraitService(db));

    public async Task<TraitDefinition> AiTraitAsync(string project, string name, string type, (string Label, string? Note)[] options, bool ai = true)
    {
        var trait = new TraitDefinition { ProjectId = project, Name = name, Type = type, AiSuggest = ai, AiHowToJudge = "judge the fruit" };
        for (var i = 0; i < options.Length; i++) trait.Options.Add(new TraitOption { Label = options[i].Label, Position = i + 1, AiNote = options[i].Note });
        S.Db.TraitDefinitions.Add(trait);
        await S.Db.SaveChangesAsync();
        return trait;
    }

    // A stored photo: a row plus a real JPEG in the fake storage.
    public async Task<PlantPhoto> AddPhotoAsync(PlantDto plant, DateOnly? takenOn = null, byte[]? bytes = null, string? project = null)
    {
        var id = Guid.NewGuid();
        var key = $"plants/{id:N}.jpg";
        S.Storage.Objects[key] = new FakeFileStorage.StoredObject(bytes ?? PhotoFixtures.Jpeg(), "image/jpeg");
        var photo = new PlantPhoto
        {
            ProjectId = project ?? Project, PhotoId = id, PlantId = plant.PlantId, TakenOn = takenOn ?? new DateOnly(2026, 7, 1),
            ObjectKey = key, ThumbKey = key + ".thumb", Width = 64, Height = 32, Bytes = 100,
            CreatedAt = DateTime.UtcNow.AddSeconds(S.Db.PlantPhotos.Count()),
        };
        S.Db.PlantPhotos.Add(photo);
        await S.Db.SaveChangesAsync();
        return photo;
    }

    public Task<AiRunDto?> StartAsync(PlantDto? plant = null, IReadOnlyList<int>? traitIds = null, string user = User, string project = Project) =>
        Runs.StartPlantRunAsync(user, project, (plant ?? Plant).PlantId, traitIds, default);

    public Task<bool> StepAsync() => Processor.RunNextAsync(default);

    public Task<AiRun> RunAsync(Guid id) => S.Db.AiRuns.AsNoTracking().SingleAsync(r => r.Id == id);
    public Task<List<AiRunItem>> ItemsAsync(Guid id) => S.Db.AiRunItems.AsNoTracking().Where(i => i.RunId == id).OrderBy(i => i.Id).ToListAsync();
    public Task<List<PlantObservation>> ObservationsAsync() => S.Db.PlantObservations.AsNoTracking().OrderBy(o => o.Id).ToListAsync();

    // Another consented user with their own project, plant (with a photo) and AI trait.
    public async Task<(string User, string Project, PlantDto Plant, TraitDefinition Trait)> OtherUserAsync(string user = "u2", string project = "p2")
    {
        S.Db.Users.Add(new User { UserId = user, Email = user + "@example.com", Password = "x" });
        await S.Db.SaveChangesAsync();
        await S.ProjectAsync(user, project);
        await Consent.SetAsync(user, true, AiHost.LocalConsentVersion, default);
        var plant = await S.FounderAsync(project);
        var trait = await AiTraitAsync(project, "Their colour", TraitTypes.Category, [("Red", null), ("Green", null)]);
        await AddPhotoAsync(plant, project: project);
        return (user, project, plant, trait);
    }
}
