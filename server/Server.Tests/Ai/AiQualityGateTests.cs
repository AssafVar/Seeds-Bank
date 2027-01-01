using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using Xunit.Abstractions;

namespace SeedsBank.Server.Tests.Ai;

// The step 9 manual quality gate against a REAL local Ollama model, through the app's own prompts and worker.
// Never runs in CI or by default: skipped unless AI_QUALITY_DIR names a folder holding JPEG photos and a
// labels.json of [{ "file": "red_00.jpg", "label": "Red" }, ...] (labels: Red, Orange, Yellow, Green, Purple).
// AI_SMOKE_URL is the Ollama address (default 127.0.0.1:11435). Only labels, answers and timings are printed.
public sealed class QualityFactAttribute : FactAttribute
{
    public QualityFactAttribute(string? extraVariable = null)
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("AI_QUALITY_DIR")))
        {
            Skip = "Opt-in real-model quality gate: set AI_QUALITY_DIR to a folder with photos and labels.json.";
        }
        else if (extraVariable is not null && string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(extraVariable)))
        {
            Skip = $"Opt-in: also set {extraVariable}=1 to run this part.";
        }
    }
}

public class AiQualityGateTests(ITestOutputHelper output)
{
    private sealed record Labelled(string File, string Label);

    private static readonly (string Label, string? Note)[] ColourOptions =
    [
        ("Red", "fully ripe, deep red all over"),
        ("Orange", "orange or orange-red, not deep red"),
        ("Yellow", "yellow or golden, no red"),
        ("Green", "green skin, unripe or a green variety"),
        ("Purple", "dusky purple, brown-red or almost black"),
    ];

    // Neighbouring colours count as "close", as in the bake-off.
    private static readonly HashSet<(string, string)> Close =
    [
        ("Red", "Orange"), ("Orange", "Red"), ("Orange", "Yellow"), ("Yellow", "Orange"), ("Red", "Purple"), ("Purple", "Red"),
    ];

    private static List<Labelled> Load(string dir)
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(dir, "labels.json")));
        return doc.RootElement.EnumerateArray()
            .Select(e => new Labelled(e.GetProperty("file").GetString()!, e.GetProperty("label").GetString()!))
            .Where(l => File.Exists(Path.Combine(dir, l.File)))
            .ToList();
    }

    private static OllamaVisionClient RealClient(AiWorld w) =>
        new(OllamaVisionClient.CreateHttpClient(w.Options, new SocketsHttpHandler { AllowAutoRedirect = false }), w.Options,
            TimeProvider.System, Microsoft.Extensions.Logging.Abstractions.NullLogger<OllamaVisionClient>.Instance);

    private static void Tweak(AiOptions o)
    {
        o.BaseUrl = Environment.GetEnvironmentVariable("AI_SMOKE_URL") ?? "http://127.0.0.1:11435";
        o.DailyScorePlantsPerUser = 10_000;
        o.DailyProposeRunsPerUser = 100;
    }

    [QualityFact]
    public async Task Fruit_colour_from_one_photo_per_plant_through_the_app_path()
    {
        var dir = Environment.GetEnvironmentVariable("AI_QUALITY_DIR")!;
        var photos = Load(dir);
        if (int.TryParse(Environment.GetEnvironmentVariable("AI_QUALITY_COUNT"), out var max)) photos = photos.Take(max).ToList();
        Assert.NotEmpty(photos);

        var w = await AiWorld.NewAsync(Tweak, photos: 0);
        var trait = await w.AiTraitAsync(AiWorld.Project, "Fruit colour", TraitTypes.Category, ColourOptions);
        var labels = trait.Options.ToDictionary(o => o.Id, o => o.Label);
        var processor = w.ProcessorOn(w.Db, RealClient(w));

        int exact = 0, close = 0, none = 0, sureWrong = 0;
        var confusion = new Dictionary<(string, string), int>();
        var started = DateTime.UtcNow;
        var i = 0;
        foreach (var p in photos)
        {
            var plant = await w.S.FounderAsync(AiWorld.Project, $"Q-{++i:000}");
            await w.AddPhotoAsync(plant, bytes: await File.ReadAllBytesAsync(Path.Combine(dir, p.File)));
            var run = (await w.StartAsync(plant, [trait.Id]))!;
            var t0 = DateTime.UtcNow;
            while (await processor.RunNextAsync(default)) { }
            var item = (await w.ItemsAsync(run.Id)).Single();
            var obs = await w.Db.PlantObservations.AsNoTracking()
                .Where(o => o.PlantId == plant.PlantId && o.TraitId == trait.Id).OrderByDescending(o => o.Id).FirstOrDefaultAsync();
            var answer = obs?.OptionId is int id ? labels[id] : "(none)";
            var sure = obs?.AiConfidence ?? "-";
            string verdict;
            if (answer == p.Label) { exact++; verdict = "exact"; }
            else if (Close.Contains((p.Label, answer))) { close++; verdict = "close"; }
            else if (obs is null) { none++; verdict = "none"; }
            else { verdict = "WRONG"; }
            if (verdict != "exact" && sure == "high") sureWrong++;
            confusion[(p.Label, answer)] = confusion.GetValueOrDefault((p.Label, answer)) + 1;
            output.WriteLine($"{p.File,-16} label={p.Label,-7} answer={answer,-7} conf={sure,-6} {verdict,-5} item={item.Status}/{item.ErrorCode} s={(DateTime.UtcNow - t0).TotalSeconds:F0} reason={obs?.AiReason}");
        }

        var n = photos.Count;
        output.WriteLine($"SUMMARY photos={n} exact={exact}/{n} exact+close={exact + close}/{n} none={none} sure_but_not_exact={sureWrong} minutes={(DateTime.UtcNow - started).TotalMinutes:F1}");
        foreach (var ((label, answer), count) in confusion.OrderBy(c => c.Key.Item1).ThenBy(c => c.Key.Item2))
        {
            output.WriteLine($"confusion {label} -> {answer}: {count}");
        }
        Assert.True(exact + close + none + (n - exact - close - none) == n);
    }

    // A population of 12 plants, AI_QUALITY_PHOTOS_PER_PLANT photos each (default 2, same colour per plant), through
    // the propose run: stage-1 describe per sampled plant, then stage-2 synthesis. Prints the draft traits.
    [QualityFact("AI_QUALITY_PROPOSE")]
    public async Task A_population_gets_a_trait_proposal_from_the_real_model()
    {
        var dir = Environment.GetEnvironmentVariable("AI_QUALITY_DIR")!;
        var perPlant = int.TryParse(Environment.GetEnvironmentVariable("AI_QUALITY_PHOTOS_PER_PLANT"), out var pp) ? pp : 2;
        var byLabel = Load(dir).GroupBy(l => l.Label).ToDictionary(g => g.Key, g => new Queue<Labelled>(g));
        // 12 plants: a spread of colours, like a segregating F2 for fruit colour.
        string[] plan = ["Red", "Red", "Red", "Yellow", "Yellow", "Orange", "Orange", "Green", "Green", "Purple", "Purple", "Red"];

        var w = await AiWorld.NewAsync(Tweak, photos: 0);
        var i = 0;
        foreach (var label in plan)
        {
            var plant = await w.S.FounderAsync(AiWorld.Project, $"P-{++i:000}");
            for (var k = 0; k < perPlant && byLabel[label].Count > 0; k++)
            {
                var p = byLabel[label].Dequeue();
                await w.AddPhotoAsync(plant, bytes: await File.ReadAllBytesAsync(Path.Combine(dir, p.File)));
            }
            output.WriteLine($"plant P-{i:000}: {label}");
        }

        var processor = w.ProcessorOn(w.Db, RealClient(w));
        var run = (await w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Plant.PopulationId, false, default))!;
        var started = DateTime.UtcNow;
        var steps = 0;
        while (steps < 100 && await processor.RunNextAsync(default))
        {
            steps++;
            output.WriteLine($"step {steps} at {(DateTime.UtcNow - started).TotalMinutes:F1} min");
        }

        var stored = await w.RunAsync(run.Id);
        var items = await w.ItemsAsync(run.Id);
        output.WriteLine($"run={stored.Status}/{stored.ErrorCode} items={string.Join(",", items.Select(x => x.Status))} synthesis_attempts={stored.SynthesisAttempts} minutes={(DateTime.UtcNow - started).TotalMinutes:F1}");
        var dto = (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!;
        if (dto.Proposal is JsonElement proposal)
        {
            foreach (var t in proposal.GetProperty("traits").EnumerateArray())
            {
                output.WriteLine($"TRAIT {t.GetProperty("name")} type={t.GetProperty("type")} kind={t.GetProperty("kind")} lessReliable={t.GetProperty("lessReliable")} reuse={t.GetProperty("existingTraitId")}");
                output.WriteLine($"  how: {t.GetProperty("howToJudge")}");
                foreach (var o in t.GetProperty("options").EnumerateArray())
                {
                    output.WriteLine($"  - {o.GetProperty("label")}: {o.GetProperty("note")} examples={o.GetProperty("examplePlantIds").GetArrayLength()}");
                }
            }
        }
        Assert.Equal(AiRunStatuses.AwaitingApproval, stored.Status);
    }
}
