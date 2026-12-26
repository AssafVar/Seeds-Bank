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

    public Task<bool> IsReachableAsync(CancellationToken ct) => Task.FromResult(true);
}
