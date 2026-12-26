using System.Text.Json.Nodes;

namespace SeedsBank.Server.Services.Ai;

// What the worker asks of a vision model: images + text + a JSON schema in, JSON text out. Generic on purpose, so
// swapping the provider changes one class. Prompting and validation live outside it.
public sealed record AiCall(
    string System,
    string UserText,
    IReadOnlyList<byte[]> Images,
    JsonNode Schema,
    int MaxTokens,
    int NumCtx,
    TimeSpan Timeout);

// Every one of these means "no suggestion" for the caller. Retry accounting: every value EXCEPT Unavailable counts as
// an attempt against the item; Unavailable (not reachable, 5xx, 401/403/408/429, model not loaded, connect timeout)
// waits and backs off without burning one.
public enum AiFailure
{
    Unavailable, // not reachable, 5xx, model not loaded, AI off
    Timeout,
    Empty,
    Truncated,   // done_reason = length
    BadResponse, // unparseable, too big, redirect, other HTTP error
}

public sealed record AiCallResult(string? Json, AiFailure? Failure)
{
    public static AiCallResult Ok(string json) => new(json, null);
    public static AiCallResult Fail(AiFailure failure) => new(null, failure);
}

public interface IAiVisionClient
{
    Task<AiCallResult> CallAsync(AiCall call, CancellationToken ct);

    // Cached 30 s server-wide, so the status endpoint cannot be used to hammer the provider.
    Task<bool> IsReachableAsync(CancellationToken ct);
}
