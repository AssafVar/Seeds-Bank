namespace SeedsBank.Server.Services.Ai;

// Registered when Ai:Enabled is false: the app runs without any AI dependency.
public sealed class DisabledAiVisionClient : IAiVisionClient
{
    public Task<AiCallResult> CallAsync(AiCall call, CancellationToken ct) =>
        Task.FromResult(AiCallResult.Fail(AiFailure.Unavailable));

    public Task<bool> IsReachableAsync(CancellationToken ct) => Task.FromResult(false);
}
