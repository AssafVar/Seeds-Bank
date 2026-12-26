using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;

namespace SeedsBank.Server.Services.Ai;

// Ollama over HTTP, exactly as proven in the bake-off: POST /api/chat, stream false, think false, a JSON-schema
// "format", temperature 0, a num_predict cap. The host comes from configuration only; the two request paths are
// constants; redirects are never followed; the answer is read with a size cap. Nothing from a request, a photo or
// the model ever becomes a URL. Logs carry the failure kind only: no host, prompt, image or model text.
public sealed class OllamaVisionClient : IAiVisionClient
{
    public const string ChatPath = "/api/chat";
    public const string TagsPath = "/api/tags";
    internal static readonly TimeSpan ReachableCacheTime = TimeSpan.FromSeconds(30);
    internal static readonly TimeSpan ReachableTimeout = TimeSpan.FromSeconds(3);

    private readonly HttpClient _http;
    private readonly AiOptions _options;
    private readonly TimeProvider _time;
    private readonly ILogger<OllamaVisionClient> _logger;
    private readonly object _gate = new();
    private readonly SemaphoreSlim _refresh = new(1, 1);   // one refresh at a time (single flight)
    private (DateTimeOffset At, bool Value)? _reachable;

    public OllamaVisionClient(HttpClient http, AiOptions options, TimeProvider time, ILogger<OllamaVisionClient> logger)
    {
        _http = http;
        _options = options;
        _time = time;
        _logger = logger;
    }

    // One handler shape for production: no redirects, no system proxy (a proxy env var must not reroute the call),
    // a short connect timeout. Request timeouts come from the per-call token.
    public static SocketsHttpHandler CreateHandler(AiOptions o) => new()
    {
        AllowAutoRedirect = false,
        UseProxy = false,
        UseCookies = false,
        ConnectTimeout = TimeSpan.FromSeconds(o.ConnectTimeoutSeconds),
        PooledConnectionLifetime = TimeSpan.FromMinutes(5),
    };

    public static HttpClient CreateHttpClient(AiOptions o, HttpMessageHandler handler)
    {
        var client = new HttpClient(handler, disposeHandler: false)
        {
            BaseAddress = new Uri(o.BaseUrl.Trim()),
            Timeout = Timeout.InfiniteTimeSpan,
            MaxResponseContentBufferSize = AiOptions.MaxResponseBytes,
        };
        return client;
    }

    public async Task<AiCallResult> CallAsync(AiCall call, CancellationToken ct)
    {
        var body = BuildBody(call);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(ClampTimeout(call.Timeout));

        try
        {
            using var request = NewRequest(HttpMethod.Post, ChatPath);
            request.Content = new StringContent(body.ToJsonString(), System.Text.Encoding.UTF8, "application/json");
            using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);

            var status = response.StatusCode;
            // Not reachable, or it asks us to wait: back off without burning an attempt. 404 = model not pulled.
            if ((int)status >= 500 || status is HttpStatusCode.NotFound or HttpStatusCode.Unauthorized
                or HttpStatusCode.Forbidden or HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests)
            {
                return Fail(AiFailure.Unavailable);
            }
            if (!response.IsSuccessStatusCode) return Fail(AiFailure.BadResponse); // 400, 413, 422 ... and a 3xx we did not follow
            if (response.Content.Headers.ContentLength > AiOptions.MaxResponseBytes) return Fail(AiFailure.BadResponse);

            var bytes = await ReadLimitedAsync(response.Content, timeout.Token);
            if (bytes is null) return Fail(AiFailure.BadResponse);

            return Interpret(bytes);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            throw; // shutdown: not ours to swallow
        }
        catch (OperationCanceledException)
        {
            // Only OUR call timeout is a Timeout. Anything else cancelled (the handler's connect timeout) means the
            // provider could not be reached.
            return Fail(timeout.IsCancellationRequested ? AiFailure.Timeout : AiFailure.Unavailable);
        }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidOperationException)
        {
            // HttpIOException is an IOException. InvalidOperationException is a safety net for a misbehaving handler.
            return Fail(AiFailure.Unavailable);
        }
    }

    // Reachable = /api/tags answers 200 AND lists the configured model. One refresh at a time: concurrent callers wait
    // for it and share its answer.
    public async Task<bool> IsReachableAsync(CancellationToken ct)
    {
        if (TryCached(out var cached)) return cached;

        await _refresh.WaitAsync(ct);
        try
        {
            if (TryCached(out cached)) return cached;

            var now = _time.GetUtcNow();
            var ok = false;
            try
            {
                using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(ReachableTimeout);
                using var request = NewRequest(HttpMethod.Get, TagsPath);
                using var response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeout.Token);
                if (response.IsSuccessStatusCode && response.Content.Headers.ContentLength is null or <= AiOptions.MaxResponseBytes)
                {
                    var bytes = await ReadLimitedAsync(response.Content, timeout.Token);
                    ok = bytes is not null && ListsModel(bytes, _options.Model);
                }
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception e) when (e is OperationCanceledException or HttpRequestException or IOException or InvalidOperationException) { }

            lock (_gate) _reachable = (now, ok);
            return ok;
        }
        finally
        {
            _refresh.Release();
        }
    }

    private bool TryCached(out bool value)
    {
        var now = _time.GetUtcNow();
        lock (_gate)
        {
            if (_reachable is { } c && now - c.At < ReachableCacheTime)
            {
                value = c.Value;
                return true;
            }
        }
        value = false;
        return false;
    }

    // models[].name (or .model), compared case-insensitively with ":latest" assumed when there is no tag.
    internal static bool ListsModel(byte[] tagsJson, string model)
    {
        try
        {
            using var doc = JsonDocument.Parse(tagsJson, new JsonDocumentOptions { MaxDepth = 16 });
            if (doc.RootElement.ValueKind != JsonValueKind.Object
                || !doc.RootElement.TryGetProperty("models", out var models) || models.ValueKind != JsonValueKind.Array)
            {
                return false;
            }
            var wanted = NormaliseModel(model);
            foreach (var m in models.EnumerateArray())
            {
                if (m.ValueKind != JsonValueKind.Object) continue;
                foreach (var field in new[] { "name", "model" })
                {
                    if (m.TryGetProperty(field, out var n) && n.ValueKind == JsonValueKind.String
                        && NormaliseModel(n.GetString()) == wanted)
                    {
                        return true;
                    }
                }
            }
        }
        catch (JsonException) { }
        return false;
    }

    private static string NormaliseModel(string? name)
    {
        var n = (name ?? "").Trim().ToLowerInvariant();
        // A tag is after the last ':' that follows the last '/' (a registry port is before a '/').
        return n.LastIndexOf(':') > n.LastIndexOf('/') ? n : n + ":latest";
    }

    // The caller's numbers can never exceed what the options allow.
    private TimeSpan ClampTimeout(TimeSpan t)
    {
        var max = TimeSpan.FromSeconds(Math.Max(_options.PerPlantTimeoutSeconds, _options.ProposeTimeoutSeconds));
        return t <= TimeSpan.Zero ? max : (t > max ? max : t);
    }

    private HttpRequestMessage NewRequest(HttpMethod method, string path)
    {
        // A relative reference against the fixed BaseAddress: the host cannot change.
        var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative));
        if (!string.IsNullOrEmpty(_options.ApiKey))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.ApiKey);
        }
        return request;
    }

    private JsonObject BuildBody(AiCall call)
    {
        var images = new JsonArray();
        foreach (var image in call.Images) images.Add(Convert.ToBase64String(image));

        var opts = new JsonObject
        {
            ["temperature"] = 0,
            ["num_predict"] = Math.Clamp(call.MaxTokens, 1, AiOptions.MaxNumPredict),
            ["num_ctx"] = Math.Clamp(call.NumCtx, 512, AiOptions.MaxNumCtx),
        };
        if (_options.NumThread > 0) opts["num_thread"] = _options.NumThread;

        var user = new JsonObject { ["role"] = "user", ["content"] = call.UserText };
        if (images.Count > 0) user["images"] = images;

        return new JsonObject
        {
            ["model"] = _options.Model,
            ["stream"] = false,
            ["think"] = false,
            ["format"] = call.Schema.DeepClone(),
            ["keep_alive"] = _options.KeepAlive,
            ["options"] = opts,
            ["messages"] = new JsonArray
            {
                new JsonObject { ["role"] = "system", ["content"] = call.System },
                user,
            },
        };
    }

    // Reads at most MaxResponseBytes; null when the body is bigger.
    private static async Task<byte[]?> ReadLimitedAsync(HttpContent content, CancellationToken ct)
    {
        await using var stream = await content.ReadAsStreamAsync(ct);
        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int read;
        while ((read = await stream.ReadAsync(chunk, ct)) > 0)
        {
            if (buffer.Length + read > AiOptions.MaxResponseBytes) return null;
            buffer.Write(chunk, 0, read);
        }
        return buffer.ToArray();
    }

    // Empty, truncated and unparseable answers are "no suggestion".
    private AiCallResult Interpret(byte[] bytes)
    {
        try
        {
            using var doc = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 16 });
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return Fail(AiFailure.BadResponse);

            if (root.TryGetProperty("done_reason", out var reason) && reason.ValueKind == JsonValueKind.String
                && reason.GetString() == "length")
            {
                return Fail(AiFailure.Truncated);
            }

            if (!root.TryGetProperty("message", out var message) || message.ValueKind != JsonValueKind.Object
                || !message.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.String)
            {
                return Fail(AiFailure.BadResponse);
            }

            var text = content.GetString();
            if (string.IsNullOrWhiteSpace(text)) return Fail(AiFailure.Empty);

            using var answer = JsonDocument.Parse(text, new JsonDocumentOptions { MaxDepth = 16 });
            return answer.RootElement.ValueKind == JsonValueKind.Object ? AiCallResult.Ok(text) : Fail(AiFailure.BadResponse);
        }
        catch (JsonException)
        {
            return Fail(AiFailure.BadResponse);
        }
    }

    private AiCallResult Fail(AiFailure failure)
    {
        _logger.LogWarning("AI provider call failed: {Failure}", failure);
        return AiCallResult.Fail(failure);
    }
}
