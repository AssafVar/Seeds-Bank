using System.Text.Json;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using Xunit.Abstractions;

namespace SeedsBank.Server.Tests.Ai;

// An opt-in check against a REAL local Ollama model. It never runs in CI or by default: it is skipped unless
// AI_SMOKE_PHOTOS names a folder of JPEG photos (and AI_SMOKE_URL the Ollama address, default 127.0.0.1:11435).
public sealed class SmokeFactAttribute : FactAttribute
{
    public SmokeFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("AI_SMOKE_PHOTOS")))
        {
            Skip = "Opt-in real-model check: set AI_SMOKE_PHOTOS to a folder of JPEG photos to run it.";
        }
    }
}

public class AiRealModelSmokeTests(ITestOutputHelper output)
{
    // Keeps the Ollama answer (token counts and timings only are printed, never the photo).
    private sealed class Recorder(HttpMessageHandler inner) : DelegatingHandler(inner)
    {
        public List<string> Bodies { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var response = await base.SendAsync(request, ct);
            if (request.RequestUri!.AbsolutePath == "/api/chat")
            {
                await response.Content.LoadIntoBufferAsync();
                Bodies.Add(await response.Content.ReadAsStringAsync(ct));
            }
            return response;
        }
    }

    [SmokeFact]
    public async Task One_plant_with_up_to_five_photos_fits_the_context_and_gets_a_suggestion_from_the_real_model()
    {
        var folder = Environment.GetEnvironmentVariable("AI_SMOKE_PHOTOS")!;
        var url = Environment.GetEnvironmentVariable("AI_SMOKE_URL") ?? "http://127.0.0.1:11435";
        var files = Directory.GetFiles(folder, "*.jpg").Order().Take(int.TryParse(Environment.GetEnvironmentVariable("AI_SMOKE_COUNT"), out var n) ? n : 5).ToList();
        Assert.NotEmpty(files);

        var w = await AiWorld.NewAsync(o =>
        {
            o.BaseUrl = url;
            if (int.TryParse(Environment.GetEnvironmentVariable("AI_SMOKE_NUMCTX"), out var ctx)) o.NumCtx = ctx;
        }, photos: 0);
        // The fruit colour trait with per-option notes, "AI can suggest".
        var colour = await w.AiTraitAsync(AiWorld.Project, "Fruit colour", TraitTypes.Category,
            [("Red", "fully ripe, deep red all over"), ("Orange", "orange or orange-red"), ("Yellow", "yellow, no red"), ("Green", "unripe, green")]);
        foreach (var file in files) await w.AddPhotoAsync(w.Plant, bytes: await File.ReadAllBytesAsync(file));

        var recorder = new Recorder(new SocketsHttpHandler { AllowAutoRedirect = false });
        var http = OllamaVisionClient.CreateHttpClient(w.Options, recorder);
        var client = new OllamaVisionClient(http, w.Options, TimeProvider.System, Microsoft.Extensions.Logging.Abstractions.NullLogger<OllamaVisionClient>.Instance);
        var processor = w.ProcessorOn(w.Db, client);
        var run = (await w.StartAsync(traitIds: [colour.Id]))!;

        var started = DateTime.UtcNow;
        await processor.RunNextAsync(default);
        var seconds = (DateTime.UtcNow - started).TotalSeconds;

        var item = (await w.ItemsAsync(run.Id)).Single();
        var stored = await w.RunAsync(run.Id);
        output.WriteLine($"photos={files.Count} NumCtx={w.Options.NumCtx} seconds={seconds:F1} item={item.Status}/{item.ErrorCode} run={stored.Status}");
        foreach (var body in recorder.Bodies)
        {
            using var doc = JsonDocument.Parse(body);
            var r = doc.RootElement;
            long Get(string name) => r.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt64() : -1;
            output.WriteLine($"prompt_eval_count={Get("prompt_eval_count")} eval_count={Get("eval_count")} total_s={Get("total_duration") / 1e9:F1} load_s={Get("load_duration") / 1e9:F1} done_reason={(r.TryGetProperty("done_reason", out var dr) ? dr.GetString() : "n/a")}");
            if (!r.TryGetProperty("done_reason", out _)) output.WriteLine("raw: " + (body.Length > 300 ? body[..300] : body));
        }
        foreach (var o in await w.ObservationsAsync())
        {
            output.WriteLine($"written: trait={o.TraitId} option={o.OptionId} confidence={o.AiConfidence} reason={o.AiReason}");
        }
        output.WriteLine($"estimate_tokens_per_photo={AiRunProcessor.TokensPerImage} (measured: 1 photo 1306, 2 photos 2372, 5 photos 5486 prompt tokens)");
        Assert.Equal(AiItemStatuses.Done, item.Status);
    }
}
