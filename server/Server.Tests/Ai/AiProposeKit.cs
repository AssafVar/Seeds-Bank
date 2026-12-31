using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Tests.Ai;

// Helpers for the step 9, S4 tests: a population of plants with photos, scripted answers for the two stages, and a
// proposal turned into an approve request.
public static class AiProposeKit
{
    // The default world: u1/p1, one population of `plants` founders (the first is AiWorld.Plant, tag TAG-SECRET-1),
    // every one with `photos` photos; the Colour (category) and Ripe (boolean) AI traits.
    public static async Task<AiWorld> WorldAsync(int plants = 5, Action<AiOptions>? tweak = null, int photos = 1, ILoggerFactory? logs = null, SeedsBank.Server.Data.AppDbContext? db = null)
    {
        var w = await AiWorld.NewAsync(tweak, photos: photos, logs: logs, db: db);
        for (var i = 1; i < plants; i++)
        {
            var p = await w.S.FounderAsync(AiWorld.Project, $"F-{i:000}");
            Assert.Equal(w.Plant.PopulationId, p.PopulationId);
            for (var n = 0; n < photos; n++) await w.AddPhotoAsync(p);
        }
        return w;
    }

    public static int Pop(this AiWorld w) => w.Plant.PopulationId;

    public static async Task<AiRunDto> ProposeAsync(this AiWorld w, bool notify = false) =>
        (await w.Runs.StartProposalAsync(AiWorld.User, AiWorld.Project, w.Pop(), notify, default))!;

    public static async Task<int> DrainAsync(this AiWorld w, int max = 200)
    {
        var steps = 0;
        while (steps < max && await w.StepAsync()) steps++;
        return steps;
    }

    // Describe and synthesize in one go; returns the run as the owner sees it.
    public static async Task<AiRunDto> ProposeAndFinishAsync(this AiWorld w)
    {
        var run = await w.ProposeAsync();
        await w.DrainAsync();
        return (await w.Runs.GetRunAsync(AiWorld.Project, run.Id, default))!;
    }

    public static string DescribeJson(string colour = "red", string damage = "1") => new JsonObject
    {
        ["fruit_colour"] = colour, ["fruit_shape"] = "round", ["fruit_surface"] = "smooth", ["fruit_size"] = "medium",
        ["leaf_form"] = "lobed", ["leaf_damage"] = damage, ["plant_vigour"] = "3", ["plant_habit"] = "upright",
    }.ToJsonString();

    public static JsonObject Opt(string label, string note = "n", params string[] examples) => new()
    {
        ["label"] = label, ["note"] = note, ["examples"] = new JsonArray(examples.Select(e => (JsonNode)JsonValue.Create(e)!).ToArray()),
    };

    public static JsonObject Trait(string name, string type = "category", string basedOn = "fruit_colour", string reuse = "", params JsonObject[] options) => new()
    {
        ["name"] = name, ["type"] = type, ["based_on"] = basedOn, ["how_to_judge"] = "Look closely.", ["reuse"] = reuse,
        ["options"] = new JsonArray((options.Length == 0 && type != "boolean" ? [Opt("Red", "red one", "S1"), Opt("Green", "green one", "S2")] : options).Select(o => (JsonNode)o).ToArray()),
    };

    public static string SynthJson(params JsonObject[] traits) =>
        new JsonObject { ["traits"] = new JsonArray(traits.Select(t => (JsonNode)t).ToArray()) }.ToJsonString();

    // Photos go to stage 1; the text-only call is stage 2.
    public static bool IsDescribe(AiCall call) => call.Images.Count > 0;

    // A scripted provider: describe answers from `describe`, the synthesis from `synth` (default: the fake's).
    public static void Script(this AiWorld w, Func<int, string>? describe = null, Func<int, AiCallResult>? synth = null)
    {
        var fake = new FakeAiVisionClient();
        w.Client.Handler = async (call, n) =>
        {
            if (IsDescribe(call) && describe is not null) return AiCallResult.Ok(describe(n));
            if (!IsDescribe(call) && synth is not null) return synth(n);
            return await fake.CallAsync(call, default);
        };
    }

    public static IEnumerable<JsonElement> ProposalTraits(AiRunDto run) =>
        run.Proposal!.Value.GetProperty("traits").EnumerateArray();

    // The approve request a breeder would send without editing anything.
    public static ApproveProposalRequest ApproveAll(AiRunDto run, Action<ApproveTraitRequest>? edit = null)
    {
        var traits = new List<ApproveTraitRequest?>();
        foreach (var t in ProposalTraits(run))
        {
            var r = new ApproveTraitRequest
            {
                Key = t.GetProperty("key").GetString()!,
                Name = t.GetProperty("name").GetString()!,
                Type = t.GetProperty("type").GetString()!,
                HowToJudge = t.TryGetProperty("howToJudge", out var h) && h.ValueKind == JsonValueKind.String ? h.GetString() : null,
                ExistingTraitId = t.TryGetProperty("existingTraitId", out var e) && e.ValueKind == JsonValueKind.Number ? e.GetInt32() : null,
                Options = t.GetProperty("options").EnumerateArray().Select(o => (ApproveOptionRequest?)new ApproveOptionRequest
                {
                    Label = o.GetProperty("label").GetString()!,
                    Note = o.TryGetProperty("note", out var n) && n.ValueKind == JsonValueKind.String ? n.GetString() : null,
                }).ToList(),
            };
            edit?.Invoke(r);
            traits.Add(r);
        }
        return new ApproveProposalRequest { Traits = traits };
    }
}
