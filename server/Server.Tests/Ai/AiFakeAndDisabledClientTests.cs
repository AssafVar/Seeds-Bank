using System.Text.Json.Nodes;
using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Tests.Ai;

public class AiFakeAndDisabledClientTests
{
    private static AiCall Call(JsonNode schema) => new("s", "u", [], schema, 800, 6144, TimeSpan.FromSeconds(5));

    [Fact]
    public async Task The_disabled_client_is_unavailable_for_every_call_and_makes_no_network_use()
    {
        var client = new DisabledAiVisionClient();
        var result = await client.CallAsync(Call(new JsonObject()), CancellationToken.None);

        Assert.Null(result.Json);
        Assert.Equal(AiFailure.Unavailable, result.Failure);
        Assert.False(await client.IsReachableAsync(CancellationToken.None));
    }

    [Fact]
    public async Task The_fake_client_answers_every_trait_deterministically_and_the_validator_accepts_it()
    {
        var traits = new[]
        {
            new AiTraitSpec(1, "Colour", AiTraitType.Category, null, [new AiOptionSpec(10, "Red", null), new AiOptionSpec(11, "Purple", null)]),
            new AiTraitSpec(2, "Early", AiTraitType.Boolean, null, []),
        };
        var prompt = AiPromptBuilder.BuildScoring(traits);

        var a = await new FakeAiVisionClient().CallAsync(Call(prompt.Schema), CancellationToken.None);
        var b = await new FakeAiVisionClient().CallAsync(Call(prompt.Schema), CancellationToken.None);

        Assert.Equal(a.Json, b.Json);
        var v = AiOutputValidator.Validate(a.Json, traits);
        Assert.Equal(2, v.Answers.Count);
        Assert.Equal(10, v.Answers[0].OptionId);
        Assert.True(v.Answers[1].BoolValue);
        Assert.Equal(FakeAiVisionClient.FakeReason, v.Answers[0].Reason);
        Assert.True(await new FakeAiVisionClient().IsReachableAsync(CancellationToken.None));
    }
}
