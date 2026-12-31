using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Photos;

namespace SeedsBank.Server.Tests.Ai;

public class OllamaVisionClientTests
{
    private sealed class Stub : HttpMessageHandler
    {
        public Func<HttpRequestMessage, string?, Task<HttpResponseMessage>> Respond { get; set; } =
            (_, _) => Task.FromResult(Chat("{\"t1\":{}}"));
        public List<(HttpMethod Method, Uri Uri, string? Body, string? Auth)> Requests { get; } = new();

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(ct);
            Requests.Add((request.Method, request.RequestUri!, body, request.Headers.Authorization?.ToString()));
            return await Respond(request, body);
        }
    }

    private sealed class CapturingLogger : ILogger<OllamaVisionClient>
    {
        public List<string> Lines { get; } = new();
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Lines.Add(formatter(state, exception) + " " + exception);
    }

    private static HttpResponseMessage Chat(string content, string? doneReason = "stop") =>
        Json(new JsonObject
        {
            ["message"] = new JsonObject { ["role"] = "assistant", ["content"] = content },
            ["done"] = true,
            ["done_reason"] = doneReason,
        }.ToJsonString());

    private static HttpResponseMessage Json(string json, HttpStatusCode status = HttpStatusCode.OK) =>
        new(status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private static readonly AiOptions Options = new()
    {
        Enabled = true, BaseUrl = "http://localhost:11435", Model = "qwen3-vl:4b-instruct", NumThread = 4, KeepAlive = "30m",
    };

    private static (OllamaVisionClient Client, Stub Stub, CapturingLogger Log, TestClock Clock) Make(AiOptions? options = null)
    {
        var o = options ?? Options;
        var stub = new Stub();
        var log = new CapturingLogger();
        var clock = new TestClock();
        var http = OllamaVisionClient.CreateHttpClient(o, stub);
        return (new OllamaVisionClient(http, o, clock, log), stub, log, clock);
    }

    private static AiCall Call(TimeSpan? timeout = null, IReadOnlyList<byte[]>? images = null) => new(
        "SYSTEM TEXT", "USER TEXT", images ?? [new byte[] { 1, 2, 3 }],
        JsonNode.Parse("{\"type\":\"object\",\"properties\":{\"t1\":{\"type\":\"object\"}}}")!, 800, 6144,
        timeout ?? TimeSpan.FromSeconds(5));

    [Fact]
    public async Task A_good_answer_returns_the_json_and_the_request_matches_the_bakeoff_call()
    {
        var (client, stub, _, _) = Make();
        var result = await client.CallAsync(Call(), CancellationToken.None);

        Assert.Null(result.Failure);
        Assert.Equal("{\"t1\":{}}", result.Json);

        var req = Assert.Single(stub.Requests);
        Assert.Equal(HttpMethod.Post, req.Method);
        Assert.Equal("http://localhost:11435/api/chat", req.Uri.ToString());
        var body = JsonNode.Parse(req.Body!)!;
        Assert.Equal("qwen3-vl:4b-instruct", (string?)body["model"]);
        Assert.False((bool)body["stream"]!);
        Assert.False((bool)body["think"]!);                       // never the thinking path
        Assert.Equal("object", (string?)body["format"]!["type"]);  // the schema is the "format"
        Assert.Equal("30m", (string?)body["keep_alive"]);
        Assert.Equal(0, (int)body["options"]!["temperature"]!);
        Assert.Equal(800, (int)body["options"]!["num_predict"]!);
        Assert.Equal(6144, (int)body["options"]!["num_ctx"]!);
        Assert.Equal(4, (int)body["options"]!["num_thread"]!);
        var messages = body["messages"]!.AsArray();
        Assert.Equal("system", (string?)messages[0]!["role"]);
        Assert.Equal("SYSTEM TEXT", (string?)messages[0]!["content"]);
        Assert.Equal("user", (string?)messages[1]!["role"]);
        Assert.Equal("USER TEXT", (string?)messages[1]!["content"]);
        Assert.Equal(Convert.ToBase64String(new byte[] { 1, 2, 3 }), (string?)messages[1]!["images"]![0]);
    }

    [Fact]
    public async Task NumThread_zero_is_left_out_so_ollama_picks_its_default()
    {
        var (client, stub, _, _) = Make(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435", NumThread = 0 });
        await client.CallAsync(Call(), CancellationToken.None);
        Assert.Null(JsonNode.Parse(stub.Requests[0].Body!)!["options"]!["num_thread"]);
    }

    [Fact]
    public async Task Every_request_goes_to_the_one_configured_host_and_a_constant_path()
    {
        var (client, stub, _, _) = Make();
        await client.CallAsync(Call(), CancellationToken.None);
        stub.Respond = (_, _) => Task.FromResult(Tags("qwen3-vl:4b-instruct"));
        await client.IsReachableAsync(CancellationToken.None);

        Assert.Equal(2, stub.Requests.Count);
        Assert.All(stub.Requests, r => Assert.Equal("localhost:11435", r.Uri.Authority));
        Assert.Equal(new[] { "/api/chat", "/api/tags" }, stub.Requests.Select(r => r.Uri.AbsolutePath).ToArray());
        Assert.All(stub.Requests, r => Assert.Equal("", r.Uri.Query));
    }

    [Fact]
    public void The_production_handler_follows_no_redirects_and_ignores_the_system_proxy()
    {
        var handler = OllamaVisionClient.CreateHandler(new AiOptions { ConnectTimeoutSeconds = 7 });
        Assert.False(handler.AllowAutoRedirect);
        Assert.False(handler.UseProxy);
        Assert.Equal(TimeSpan.FromSeconds(7), handler.ConnectTimeout);

        var http = OllamaVisionClient.CreateHttpClient(new AiOptions { BaseUrl = "http://localhost:11435" }, handler);
        Assert.Equal(AiOptions.MaxResponseBytes, http.MaxResponseContentBufferSize);
        Assert.Equal("http://localhost:11435/", http.BaseAddress!.ToString());
    }

    [Fact]
    public async Task A_redirect_is_not_followed_and_is_a_bad_response()
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) =>
        {
            var r = new HttpResponseMessage(HttpStatusCode.Redirect);
            r.Headers.Location = new Uri("http://evil.example/steal");
            return Task.FromResult(r);
        };
        var result = await client.CallAsync(Call(), CancellationToken.None);

        Assert.Equal(AiFailure.BadResponse, result.Failure);
        Assert.Single(stub.Requests);
    }

    [Fact]
    public async Task The_api_key_is_sent_as_a_bearer_token_only_when_set_and_never_logged()
    {
        var (client, stub, log, _) = Make(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435", ApiKey = "tok-123" });
        stub.Respond = (_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.InternalServerError));
        await client.CallAsync(Call(), CancellationToken.None);

        Assert.Equal("Bearer tok-123", stub.Requests[0].Auth);
        Assert.DoesNotContain(log.Lines, l => l.Contains("tok-123"));

        var (plain, plainStub, _, _) = Make();
        await plain.CallAsync(Call(), CancellationToken.None);
        Assert.Null(plainStub.Requests[0].Auth);
    }

    [Theory]
    [InlineData(HttpStatusCode.InternalServerError, AiFailure.Unavailable)]
    [InlineData(HttpStatusCode.BadGateway, AiFailure.Unavailable)]
    [InlineData(HttpStatusCode.ServiceUnavailable, AiFailure.Unavailable)]
    [InlineData(HttpStatusCode.NotFound, AiFailure.Unavailable)]        // model not pulled
    [InlineData(HttpStatusCode.Unauthorized, AiFailure.Unavailable)]    // a proxy token problem: wait, do not burn attempts
    [InlineData(HttpStatusCode.Forbidden, AiFailure.Unavailable)]
    [InlineData(HttpStatusCode.RequestTimeout, AiFailure.Unavailable)]
    [InlineData(HttpStatusCode.TooManyRequests, AiFailure.Unavailable)]
    [InlineData(HttpStatusCode.BadRequest, AiFailure.BadResponse)]
    [InlineData(HttpStatusCode.RequestEntityTooLarge, AiFailure.BadResponse)]
    [InlineData(HttpStatusCode.UnprocessableEntity, AiFailure.BadResponse)]
    public async Task An_http_error_maps_to_the_right_failure(HttpStatusCode status, AiFailure expected)
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Json("{\"error\":\"boom\"}", status));
        var result = await client.CallAsync(Call(), CancellationToken.None);

        Assert.Null(result.Json);
        Assert.Equal(expected, result.Failure);
    }

    [Fact]
    public async Task A_refused_connection_is_unavailable()
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => throw new HttpRequestException("Connection refused");
        Assert.Equal(AiFailure.Unavailable, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task A_stream_that_breaks_while_reading_is_unavailable_not_a_crash()
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new BrokenStream()) });
        Assert.Equal(AiFailure.Unavailable, (await client.CallAsync(Call(), CancellationToken.None)).Failure);

        stub.Respond = (_, _) => throw new IOException("connection reset");
        Assert.Equal(AiFailure.Unavailable, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
        stub.Respond = (_, _) => throw new InvalidOperationException("handler misbehaved");
        Assert.Equal(AiFailure.Unavailable, (await client.CallAsync(Call(), CancellationToken.None)).Failure);

        stub.Respond = (_, _) => throw new IOException("reset");
        Assert.False(await Make().Client.IsReachableAsync(CancellationToken.None));
    }

    private sealed class BrokenStream : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => throw new IOException("The response ended prematurely.");
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    // A connect timeout is "cannot reach the provider" (back off), never the call's own Timeout (an attempt).
    [Fact]
    public async Task A_real_connect_timeout_to_a_black_holed_address_is_unavailable_not_timeout()
    {
        var o = new AiOptions { Enabled = true, BaseUrl = "http://10.255.255.1:11434", ConnectTimeoutSeconds = 1 };
        using var handler = OllamaVisionClient.CreateHandler(o);
        var client = new OllamaVisionClient(OllamaVisionClient.CreateHttpClient(o, handler), o, new TestClock(), new CapturingLogger());

        var result = await client.CallAsync(Call(TimeSpan.FromSeconds(60)), CancellationToken.None);
        Assert.Equal(AiFailure.Unavailable, result.Failure);
    }

    [Fact]
    public async Task A_cancellation_that_is_not_our_timeout_or_the_callers_token_is_unavailable()
    {
        // What a handler's own connect timeout looks like if it surfaces as a cancellation.
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => throw new TaskCanceledException("connect timed out", new TimeoutException());
        Assert.Equal(AiFailure.Unavailable, (await client.CallAsync(Call(TimeSpan.FromSeconds(60)), CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task Max_tokens_context_and_timeout_are_clamped_to_the_options_maxima()
    {
        var (client, stub, _, _) = Make();
        var call = Call() with { MaxTokens = 1_000_000, NumCtx = 10_000_000 };
        await client.CallAsync(call, CancellationToken.None);

        var body = JsonNode.Parse(stub.Requests[0].Body!)!;
        Assert.Equal(AiOptions.MaxNumPredict, (int)body["options"]!["num_predict"]!);
        Assert.Equal(AiOptions.MaxNumCtx, (int)body["options"]!["num_ctx"]!);

        // A huge timeout is cut to the configured maximum: a hanging call ends at it.
        var o = new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435", PerPlantTimeoutSeconds = 1, ProposeTimeoutSeconds = 1 };
        var hanging = new OllamaVisionClient(OllamaVisionClient.CreateHttpClient(o, new HangingHandler()), o, new TestClock(), new CapturingLogger());
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var result = await hanging.CallAsync(Call(TimeSpan.FromHours(5)), CancellationToken.None);
        Assert.Equal(AiFailure.Timeout, result.Failure);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(10));
    }

    [Fact]
    public async Task A_hanging_request_is_cancelled_by_the_call_timeout()
    {
        var o = Options;
        var hanging = new OllamaVisionClient(OllamaVisionClient.CreateHttpClient(o, new HangingHandler()), o, new TestClock(), new CapturingLogger());

        var result = await hanging.CallAsync(Call(TimeSpan.FromMilliseconds(100)), CancellationToken.None);
        Assert.Equal(AiFailure.Timeout, result.Failure);
    }

    private sealed class HangingHandler : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            await Task.Delay(Timeout.Infinite, ct);
            return new HttpResponseMessage();
        }
    }

    [Fact]
    public async Task Shutdown_cancellation_is_not_a_timeout_and_is_not_swallowed()
    {
        var o = Options;
        var hanging = new OllamaVisionClient(OllamaVisionClient.CreateHttpClient(o, new HangingHandler()), o, new TestClock(), new CapturingLogger());
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(50));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => hanging.CallAsync(Call(TimeSpan.FromSeconds(30)), cts.Token));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   \n")]
    public async Task An_empty_answer_is_empty(string content)
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Chat(content));
        Assert.Equal(AiFailure.Empty, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task A_truncated_answer_is_truncated_even_when_the_partial_json_parses()
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Chat("{\"t1\":{}}", doneReason: "length"));
        Assert.Equal(AiFailure.Truncated, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
    }

    [Theory]
    [InlineData("{\"t1\":")]            // cut off
    [InlineData("not json at all")]
    [InlineData("[1,2,3]")]             // valid json, not an object
    [InlineData("\"text\"")]
    public async Task An_unparseable_answer_is_a_bad_response(string content)
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Chat(content));
        Assert.Equal(AiFailure.BadResponse, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("[]")]
    [InlineData("{\"done\":true}")]                       // no message
    [InlineData("{\"message\":{\"content\":5}}")]          // content not a string
    public async Task A_malformed_envelope_is_a_bad_response(string envelope)
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Json(envelope));
        Assert.Equal(AiFailure.BadResponse, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task A_response_over_the_size_cap_is_rejected_by_header_and_by_streaming()
    {
        var (client, stub, _, _) = Make();
        var big = new string('a', AiOptions.MaxResponseBytes + 10);

        stub.Respond = (_, _) => Task.FromResult(Json("{\"message\":{\"content\":\"" + big + "\"}}"));
        Assert.Equal(AiFailure.BadResponse, (await client.CallAsync(Call(), CancellationToken.None)).Failure);

        // No Content-Length (chunked): the reader still stops at the cap.
        stub.Respond = (_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StreamContent(new ThrottledStream(AiOptions.MaxResponseBytes + 10)),
        });
        Assert.Equal(AiFailure.BadResponse, (await client.CallAsync(Call(), CancellationToken.None)).Failure);
    }

    private sealed class ThrottledStream : Stream
    {
        private long _left;
        public ThrottledStream(long length) => _left = length;
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count)
        {
            var n = (int)Math.Min(count, _left);
            Array.Fill(buffer, (byte)'a', offset, n);
            _left -= n;
            return n;
        }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    [Fact]
    public async Task Failures_are_logged_as_a_kind_only_never_prompt_image_model_text_or_host()
    {
        var (client, stub, log, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Chat("SECRET-MODEL-TEXT", doneReason: "length"));
        await client.CallAsync(Call(images: [Encoding.ASCII.GetBytes("IMAGEBYTES")]), CancellationToken.None);
        stub.Respond = (_, _) => throw new HttpRequestException("failed to reach http://localhost:11435 with USER TEXT");
        await client.CallAsync(Call(), CancellationToken.None);

        Assert.NotEmpty(log.Lines);
        var all = string.Join("\n", log.Lines);
        foreach (var banned in new[] { "SECRET-MODEL-TEXT", "USER TEXT", "SYSTEM TEXT", "IMAGEBYTES", "localhost", "11435", Convert.ToBase64String(Encoding.ASCII.GetBytes("IMAGEBYTES")) })
        {
            Assert.DoesNotContain(banned, all);
        }
    }

    private static HttpResponseMessage Tags(params string[] names) =>
        Json(new JsonObject { ["models"] = new JsonArray(names.Select(n => (JsonNode)new JsonObject { ["name"] = n, ["model"] = n }).ToArray()) }.ToJsonString());

    [Fact]
    public async Task Reachability_checks_tags_and_is_cached_for_30_seconds_server_wide()
    {
        var (client, stub, _, clock) = Make();
        var ok = true;
        stub.Respond = (_, _) => Task.FromResult(ok ? Tags("qwen3-vl:4b-instruct") : new HttpResponseMessage(HttpStatusCode.InternalServerError));

        Assert.True(await client.IsReachableAsync(CancellationToken.None));
        ok = false;
        Assert.True(await client.IsReachableAsync(CancellationToken.None));   // cached
        Assert.Single(stub.Requests);
        Assert.Equal(HttpMethod.Get, stub.Requests[0].Method);

        clock.Advance(TimeSpan.FromSeconds(31));
        Assert.False(await client.IsReachableAsync(CancellationToken.None));
        Assert.Equal(2, stub.Requests.Count);
    }

    [Theory]
    [InlineData("qwen3-vl:4b-instruct", true)]
    [InlineData("QWEN3-VL:4B-INSTRUCT", true)]
    [InlineData("qwen3-vl:4b-thinking", false)]          // another tag of the same family is not our model
    [InlineData("qwen3-vl:8b-instruct", false)]
    [InlineData("llama3", false)]
    public async Task Reachable_only_when_tags_lists_the_configured_model(string listed, bool expected)
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Tags("other:1b", listed));
        Assert.Equal(expected, await client.IsReachableAsync(CancellationToken.None));
    }

    [Fact]
    public async Task A_model_without_a_tag_matches_latest_in_both_directions()
    {
        var o = new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435", Model = "mymodel" };
        var stub = new Stub { Respond = (_, _) => Task.FromResult(Tags("mymodel:latest")) };
        var client = new OllamaVisionClient(OllamaVisionClient.CreateHttpClient(o, stub), o, new TestClock(), new CapturingLogger());
        Assert.True(await client.IsReachableAsync(CancellationToken.None));

        var o2 = new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435", Model = "mymodel:latest" };
        var stub2 = new Stub { Respond = (_, _) => Task.FromResult(Tags("mymodel")) };
        var client2 = new OllamaVisionClient(OllamaVisionClient.CreateHttpClient(o2, stub2), o2, new TestClock(), new CapturingLogger());
        Assert.True(await client2.IsReachableAsync(CancellationToken.None));
    }

    [Theory]
    [InlineData("{\"models\":[]}")]
    [InlineData("{}")]
    [InlineData("[]")]
    [InlineData("not json")]
    [InlineData("{\"models\":[5,null,{\"name\":7}]}")]
    public async Task An_empty_or_malformed_tags_answer_is_not_reachable(string body)
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => Task.FromResult(Json(body));
        Assert.False(await client.IsReachableAsync(CancellationToken.None));
    }

    [Fact]
    public async Task Concurrent_status_checks_share_one_refresh()
    {
        var (client, stub, _, _) = Make();
        var gate = new TaskCompletionSource();
        stub.Respond = async (_, _) => { await gate.Task; return Tags("qwen3-vl:4b-instruct"); };

        var tasks = Enumerable.Range(0, 20).Select(_ => Task.Run(() => client.IsReachableAsync(CancellationToken.None))).ToArray();
        await Task.Delay(200);
        gate.SetResult();
        var results = await Task.WhenAll(tasks);

        Assert.All(results, Assert.True);
        Assert.Single(stub.Requests);
    }

    [Fact]
    public async Task An_unreachable_provider_is_not_reachable_and_does_not_throw()
    {
        var (client, stub, _, _) = Make();
        stub.Respond = (_, _) => throw new HttpRequestException("down");
        Assert.False(await client.IsReachableAsync(CancellationToken.None));
    }

    // ---- what the real request body contains (the consent notice's promise) ----

    [Fact]
    public async Task A_plant_run_sends_exactly_the_documented_body_and_no_user_project_field_plant_or_location_text()
    {
        var w = await AiWorld.NewAsync(photos: 0);
        var user = await w.Db.Users.SingleAsync(u => u.UserId == AiWorld.User);
        user.UserName = "Zelda Quartermain";
        user.Email = "zelda.quartermain@example.org";
        (await w.Db.Projects.SingleAsync(p => p.ProjectId == AiWorld.Project)).ProjectName = "Hilltop-Orchard-Trial-77";
        await w.Db.SaveChangesAsync();
        await w.S.Fields.CreateAsync(AiWorld.Project, new SeedsBank.Server.DTOs.FieldRequest
        {
            Name = "Back-Meadow-Plot-9", ShapeType = "rectangle", LandWidth = 10, LandLength = 10, PlantSpacing = 1, RowSpacing = 1,
        });
        await w.AddPhotoAsync(w.Plant, bytes: PhotoFixtures.JpegWithMetadata(1400, 900));

        var (client, stub, _, _) = Make(new AiOptions
        {
            Enabled = true, BaseUrl = "http://localhost:11435", Model = "qwen3-vl:4b-instruct", NumThread = 4, KeepAlive = "30m",
        });
        var processor = w.ProcessorOn(w.Db, client);
        await w.StartAsync();

        await processor.RunNextAsync(default);

        var request = Assert.Single(stub.Requests, r => r.Uri.AbsolutePath == "/api/chat");
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Null(request.Auth);
        var body = JsonNode.Parse(request.Body!)!.AsObject();
        Assert.Equal(["format", "keep_alive", "messages", "model", "options", "stream", "think"], body.Select(p => p.Key).Order().ToArray());
        Assert.Equal(["num_ctx", "num_predict", "num_thread", "temperature"], body["options"]!.AsObject().Select(p => p.Key).Order().ToArray());
        var messages = body["messages"]!.AsArray();
        Assert.Equal(["system", "user"], messages.Select(m => m!["role"]!.GetValue<string>()).ToArray());
        Assert.Equal(["content", "images", "role"], messages[1]!.AsObject().Select(p => p.Key).Order().ToArray());
        var image = Assert.Single(messages[1]!["images"]!.AsArray()).GetValue<string>();
        var jpeg = Convert.FromBase64String(image);
        Assert.False(PhotoFixtures.Contains(jpeg, "Exif"));
        Assert.False(PhotoFixtures.Contains(jpeg, PhotoFixtures.Secret));

        // The text parts (everything but the base64 picture) hold none of the seeded identities.
        var text = request.Body!.Replace(image, "");
        foreach (var word in new[]
        {
            "Zelda", "Quartermain", "zelda.quartermain", "example.org", "Hilltop", "Orchard", "Back-Meadow", "Plot-9",
            "TAG-SECRET-1", w.Plant.PlantId, AiWorld.Project, AiWorld.User, "u1@example.com", PhotoFixtures.Secret,
        })
        {
            Assert.DoesNotContain(word, text);
        }
        Assert.Contains("Colour", text);
    }
}
