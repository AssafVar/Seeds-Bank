using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core.Features;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Tests.Security;

// The real pipeline on Kestrel for photo delivery: the batch route's input validation (the automatic 400),
// its rate limit, Cache-Control: no-store on /api answers, and the minimum upload data rate.
public class PhotoDeliveryHostingTests : IAsyncLifetime
{
    private sealed class TestAuth(IOptionsMonitor<AuthenticationSchemeOptions> o, ILoggerFactory l, UrlEncoder e)
        : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
    {
        protected override Task<AuthenticateResult> HandleAuthenticateAsync() =>
            Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(
                new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim("userId", "u1") }, "Test")), "Test")));
    }

    private WebApplication _app = null!;
    private HttpClient _client = null!;
    private readonly Mock<IPlantPhotoService> _photos = new();
    private TimeSpan? _seenGrace;
    private double? _seenRate;

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AllowedHosts"] = "127.0.0.1",
            ["RateLimiting:OfflinePermitLimit"] = "5",
        });
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        var photoId = Guid.NewGuid();
        _photos.Setup(p => p.ListAsync("p1", "plant1")).ReturnsAsync(new List<PlantPhotoDto>());
        _photos.Setup(p => p.GetAsync("p1", "plant1", photoId)).ReturnsAsync(new PlantPhotoDto { PhotoId = photoId, PlantId = "plant1", Url = "u", ThumbUrl = "t" });
        _photos.Setup(p => p.GetUrlsAsync("p1", It.IsAny<PhotoUrlsRequest>()))
            .ReturnsAsync(new PhotoUrlsResponse { Items = { new PhotoUrlDto { PhotoId = photoId, Url = "https://s/x?sig=1", ExpiresAt = DateTime.UtcNow.AddSeconds(60) } } });
        _photos.Setup(p => p.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadPhotoResult(new PlantPhotoDto { PhotoId = photoId, PlantId = "plant1", Url = "u", ThumbUrl = "t" }, true));
        PhotoId = photoId;
        builder.Services.AddSingleton(projects.Object);
        builder.Services.AddSingleton(_photos.Object);
        builder.Services.AddControllers().AddApplicationPart(typeof(ProjectPhotosController).Assembly);
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestAuth>("Test", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddSameOriginHosting(builder.Configuration);

        _app = builder.Build();
        _app.UseMiddleware<ApiNoStoreMiddleware>();
        // Records the data-rate floor the upload route set on this request (read after the pipeline ran).
        _app.Use(async (context, next) =>
        {
            await next();
            if (context.Request.Method == "POST" && context.Request.Path.Value!.EndsWith("/photos"))
            {
                var min = context.Features.Get<IHttpMinRequestBodyDataRateFeature>()?.MinDataRate;
                _seenRate = min?.BytesPerSecond;
                _seenGrace = min?.GracePeriod;
            }
        });
        _app.UseExceptionHandler(errorApp => errorApp.Run(GlobalExceptionHandler.HandleAsync));
        _app.UseAuthentication();
        _app.UseAuthorization();
        _app.MapControllers();
        _app.MapHealthChecks("/api/health");
        _app.MapGet("/api/own-cache", (HttpContext c) => { c.Response.Headers.CacheControl = "public, max-age=60"; return "x"; });
        _app.MapGet("/not-api", () => "x");
        await _app.StartAsync();
        var address = _app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        _client = new HttpClient { BaseAddress = new Uri(address) };
    }

    private Guid PhotoId { get; set; }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
    }

    private const string Plant = "/api/projects/u1/p1/plants/plant1/photos";
    private const string Urls = "/api/projects/u1/p1/photos/urls";

    private static StringContent Json(object body) => new(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json");

    // ---- no-store ----

    [Fact]
    public async Task Photo_answers_are_no_store_list_single_and_the_batch()
    {
        var list = await _client.GetAsync(Plant);
        var single = await _client.GetAsync($"{Plant}/{PhotoId}");
        var batch = await _client.PostAsync(Urls, Json(new { photoIds = new[] { PhotoId }, size = "thumb" }));

        foreach (var response in new[] { list, single, batch })
        {
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.True(response.Headers.CacheControl!.NoStore);
            Assert.Contains("no-store", response.Headers.GetValues("Cache-Control"));
        }
    }

    [Fact]
    public async Task Errors_and_misses_under_api_are_no_store_too()
    {
        var missing = await _client.GetAsync($"{Plant}/{Guid.NewGuid()}");
        var invalid = await _client.PostAsync(Urls, Json(new { photoIds = Array.Empty<Guid>(), size = "thumb" }));

        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, invalid.StatusCode);
        Assert.Contains("no-store", missing.Headers.GetValues("Cache-Control"));
        Assert.Contains("no-store", invalid.Headers.GetValues("Cache-Control"));
    }

    [Fact]
    public async Task An_answer_that_chose_its_own_cache_control_keeps_it_and_the_health_probe_and_non_api_paths_are_untouched()
    {
        var own = await _client.GetAsync("/api/own-cache");
        var health = await _client.GetAsync("/api/health");
        var other = await _client.GetAsync("/not-api");

        Assert.Equal("public, max-age=60", string.Join(",", own.Headers.GetValues("Cache-Control")));
        // The probe keeps the header the framework's own health check gives it, not ours.
        Assert.Equal("no-store, no-cache", string.Join(",", health.Headers.GetValues("Cache-Control")));
        Assert.False(other.Headers.Contains("Cache-Control"));
    }

    // ---- the batch route's validation ----

    [Fact]
    public async Task The_batch_with_one_to_sixty_ids_and_a_known_size_is_200_with_items()
    {
        var response = await _client.PostAsync(Urls, Json(new { photoIds = Enumerable.Range(0, 60).Select(_ => Guid.NewGuid()), size = "display" }));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(PhotoId, json.RootElement.GetProperty("items")[0].GetProperty("photoId").GetGuid());
        Assert.True(json.RootElement.GetProperty("items")[0].TryGetProperty("expiresAt", out _));
    }

    [Theory]
    [InlineData("none")]
    [InlineData("sixty-one")]
    [InlineData("no-size")]
    [InlineData("bad-size")]
    [InlineData("wrong-case")]
    [InlineData("no-ids")]
    [InlineData("empty-body")]
    public async Task The_batch_refuses_bad_input_with_400_and_never_reaches_the_service(string kind)
    {
        object body = kind switch
        {
            "none" => new { photoIds = Array.Empty<Guid>(), size = "thumb" },
            "sixty-one" => new { photoIds = Enumerable.Range(0, 61).Select(_ => Guid.NewGuid()), size = "thumb" },
            "no-size" => new { photoIds = new[] { Guid.NewGuid() } },
            "bad-size" => new { photoIds = new[] { Guid.NewGuid() }, size = "huge" },
            "wrong-case" => new { photoIds = new[] { Guid.NewGuid() }, size = "Thumb" },
            "no-ids" => new { size = "thumb" },
            _ => new { },
        };

        var response = await _client.PostAsync(Urls, Json(body));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        _photos.Verify(p => p.GetUrlsAsync(It.IsAny<string>(), It.IsAny<PhotoUrlsRequest>()), Times.Never);
    }

    [Fact]
    public async Task The_batch_refuses_an_id_that_is_not_a_guid_and_a_body_over_16_KB()
    {
        var notGuid = await _client.PostAsync(Urls, new StringContent("{\"photoIds\":[\"not-a-guid\"],\"size\":\"thumb\"}", Encoding.UTF8, "application/json"));
        var huge = await _client.PostAsync(Urls, new StringContent("{\"photoIds\":[\"" + new string('a', 20_000) + "\"],\"size\":\"thumb\"}", Encoding.UTF8, "application/json"));

        Assert.Equal(HttpStatusCode.BadRequest, notGuid.StatusCode);
        Assert.True(huge.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.RequestEntityTooLarge);
        _photos.Verify(p => p.GetUrlsAsync(It.IsAny<string>(), It.IsAny<PhotoUrlsRequest>()), Times.Never);
    }

    [Fact]
    public async Task The_batch_has_its_own_per_user_rate_limit_and_answers_429_with_retry_after()
    {
        var last = HttpStatusCode.OK;
        HttpResponseMessage? limited = null;
        for (var i = 0; i < 7; i++)
        {
            var response = await _client.PostAsync(Urls, Json(new { photoIds = new[] { PhotoId }, size = "thumb" }));
            last = response.StatusCode;
            if (last == HttpStatusCode.TooManyRequests) { limited = response; break; }
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, last);
        Assert.True(limited!.Headers.Contains("Retry-After"));
        // The photo list is a different budget.
        Assert.Equal(HttpStatusCode.OK, (await _client.GetAsync(Plant)).StatusCode);
    }

    // ---- the upload's minimum data rate ----

    [Fact]
    public async Task The_upload_route_raises_the_minimum_request_body_data_rate_on_that_request()
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(Guid.NewGuid().ToString()), "photoId" },
            { new ByteArrayContent(new byte[100]), "file", "a.jpg" },
        };

        var response = await _client.PostAsync(Plant, form);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        Assert.Equal(5_120, _seenRate);
        Assert.Equal(TimeSpan.FromSeconds(10), _seenGrace);
    }
}

// The upload filter's data-rate floor, on a fake feature (Kestrel's real one is checked above).
public class PhotoBodySizeFilterDataRateTests
{
    private sealed class Feature : IHttpMinRequestBodyDataRateFeature
    {
        public Microsoft.AspNetCore.Server.Kestrel.Core.MinDataRate? MinDataRate { get; set; }
    }

    private sealed class UnsupportedFeature : IHttpMinRequestBodyDataRateFeature
    {
        public Microsoft.AspNetCore.Server.Kestrel.Core.MinDataRate? MinDataRate
        {
            get => null;
            set => throw new NotSupportedException();
        }
    }

    private static Microsoft.AspNetCore.Mvc.Filters.ResourceExecutingContext Context(HttpContext http) =>
        new(new Microsoft.AspNetCore.Mvc.ActionContext(http, new Microsoft.AspNetCore.Routing.RouteData(), new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor()),
            new List<Microsoft.AspNetCore.Mvc.Filters.IFilterMetadata>(), new List<Microsoft.AspNetCore.Mvc.ModelBinding.IValueProviderFactory>());

    [Fact]
    public void The_floor_is_5_KB_a_second_after_a_10_second_grace_and_is_set_before_the_body_is_read()
    {
        var feature = new Feature();
        var http = new DefaultHttpContext();
        http.Features.Set<IHttpMinRequestBodyDataRateFeature>(feature);

        new PhotoBodySizeFilter().OnResourceExecuting(Context(http));

        Assert.Equal(5_120, feature.MinDataRate!.BytesPerSecond);
        Assert.Equal(TimeSpan.FromSeconds(10), feature.MinDataRate.GracePeriod);
    }

    [Fact]
    public void A_server_without_the_feature_or_a_protocol_that_refuses_it_is_not_an_error()
    {
        var none = new DefaultHttpContext();
        var unsupported = new DefaultHttpContext();
        unsupported.Features.Set<IHttpMinRequestBodyDataRateFeature>(new UnsupportedFeature());

        var filter = new PhotoBodySizeFilter();
        var a = Context(none);
        var b = Context(unsupported);
        filter.OnResourceExecuting(a);
        filter.OnResourceExecuting(b);

        Assert.Null(a.Result);
        Assert.Null(b.Result);
    }

    [Fact]
    public void An_over_size_body_is_still_refused_with_413_before_anything_else()
    {
        var http = new DefaultHttpContext();
        http.Request.ContentLength = 9_000_000;
        var context = Context(http);

        new PhotoBodySizeFilter().OnResourceExecuting(context);

        Assert.Equal(413, Assert.IsType<Microsoft.AspNetCore.Mvc.ObjectResult>(context.Result).StatusCode);
    }
}
