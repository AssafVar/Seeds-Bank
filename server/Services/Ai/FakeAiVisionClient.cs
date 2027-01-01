using System.Text.Json;
using System.Text.Json.Nodes;

namespace SeedsBank.Server.Services.Ai;

// Deterministic answers for UI work and tests without a model. Refused outside Development (AiOptionsValidator).
// For each property of the schema it picks the first enum value that is not "can't tell".
public sealed class FakeAiVisionClient : IAiVisionClient
{
    public const string FakeReason = "Fake answer for development.";

    public Task<AiCallResult> CallAsync(AiCall call, CancellationToken ct)
    {
        var answer = new JsonObject();
        if (call.Schema["properties"] is JsonObject describe && describe.ContainsKey(AiDescribeSlots.Keys[0]))
        {
            return Task.FromResult(AiCallResult.Ok(Describe(call).ToJsonString(new JsonSerializerOptions())));
        }
        if (call.Schema["properties"] is JsonObject synthesis && synthesis.ContainsKey("traits"))
        {
            return Task.FromResult(AiCallResult.Ok(Synthesis().ToJsonString(new JsonSerializerOptions())));
        }
        if (call.Schema["properties"] is JsonObject props)
        {
            foreach (var (key, def) in props)
            {
                var value = def?["properties"]?["value"]?["enum"] is JsonArray values
                    ? values.Select(v => v?.GetValue<string>()).FirstOrDefault(v => v is not null && v != AiPromptBuilder.CantTell)
                    : null;
                answer[key] = new JsonObject
                {
                    ["value"] = value ?? AiPromptBuilder.CantTell,
                    ["confidence"] = "medium",
                    ["reason"] = FakeReason,
                };
            }
        }
        return Task.FromResult(AiCallResult.Ok(answer.ToJsonString(new JsonSerializerOptions())));
    }

    // Stage 1 of a proposal: the fruit colour follows the size of the first photo, so a sample is not all alike.
    private static JsonObject Describe(AiCall call)
    {
        var colours = new[] { "red", "green", "yellow" };
        var pick = call.Images.Count == 0 ? 0 : call.Images[0].Length % colours.Length;
        return new JsonObject
        {
            ["fruit_colour"] = colours[pick], ["fruit_shape"] = "round", ["fruit_surface"] = "smooth", ["fruit_size"] = "medium",
            ["leaf_form"] = "lobed", ["leaf_damage"] = (pick + 1).ToString(), ["plant_vigour"] = "3", ["plant_habit"] = "upright",
        };
    }

    // Stage 2: two fixed traits about the first plants of the sample.
    private static JsonObject Synthesis() => new()
    {
        ["traits"] = new JsonArray(
            new JsonObject
            {
                ["name"] = "Fruit colour", ["type"] = "category", ["based_on"] = "fruit_colour", ["how_to_judge"] = "Look at the ripe fruit.", ["reuse"] = "",
                ["options"] = new JsonArray(
                    new JsonObject { ["label"] = "Red", ["note"] = "Fully red.", ["examples"] = new JsonArray("S1") },
                    new JsonObject { ["label"] = "Green", ["note"] = "Green when ripe.", ["examples"] = new JsonArray("S2") },
                    new JsonObject { ["label"] = "Yellow", ["note"] = "Yellow when ripe.", ["examples"] = new JsonArray("S3") }),
            },
            new JsonObject
            {
                ["name"] = "Leaf damage", ["type"] = "scale", ["based_on"] = "leaf_damage", ["how_to_judge"] = "How much of the leaf is marked.", ["reuse"] = "",
                ["options"] = new JsonArray(
                    new JsonObject { ["label"] = "None", ["note"] = "Clean leaves.", ["examples"] = new JsonArray("S1") },
                    new JsonObject { ["label"] = "Some", ["note"] = "A few marks.", ["examples"] = new JsonArray("S2") },
                    new JsonObject { ["label"] = "A lot", ["note"] = "Many marks.", ["examples"] = new JsonArray("S3") }),
            }),
    };

    public Task<bool> IsReachableAsync(CancellationToken ct) => Task.FromResult(true);
}
