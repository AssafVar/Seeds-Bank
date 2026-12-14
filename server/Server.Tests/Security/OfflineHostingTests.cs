using System.Net;
using System.Security.Claims;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Security;

// The real pipeline (Kestrel, model binding, filters, error handler) for the offline routes: the answer
// contract the client relies on. 429 and 5xx mean "nothing was applied, try again later"; only a 200 carries
// per-item refusals; every answer is no-store.
public class OfflineHostingTests : IAsyncLifetime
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
    private readonly Mock<IObservationService> _observations = new();
    private readonly Mock<IOfflineBundleService> _bundles = new();

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["AllowedHosts"] = "127.0.0.1",
            ["RateLimiting:OfflinePermitLimit"] = "6",
        });
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        _observations.Setup(o => o.SyncAsync("p1", It.IsAny<SyncObservationsRequest>()))
            .ReturnsAsync((string _, SyncObservationsRequest r) => new SyncObservationsResponse
            {
                Results = r.Items.Select(i => new SyncObservationResult { ClientId = i.ClientId, Status = "created" }).ToList(),
            });
        _bundles.Setup(b => b.GetBundleAsync("p1", 7, It.IsAny<int>(), It.IsAny<int>()))
            .ReturnsAsync(new OfflineBundleDto
            {
                ProjectId = "p1",
                Population = new OfflinePopulationDto { Id = 7, Label = "F2", Name = "x" },
                Plants = new PagedResultDto<OfflinePlantDto> { Page = 1, PageSize = 500 },
            });
        builder.Services.AddSingleton(projects.Object);
        builder.Services.AddSingleton(_observations.Object);
        builder.Services.AddSingleton(_bundles.Object);
        builder.Services.AddControllers().AddApplicationPart(typeof(OfflineController).Assembly);
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestAuth>("Test", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddSameOriginHosting(builder.Configuration);

        _app = builder.Build();
        _app.UseMiddleware<ApiNoStoreMiddleware>();
        _app.UseExceptionHandler(errorApp => errorApp.Run(GlobalExceptionHandler.HandleAsync));
        _app.UseAuthentication();
        _app.UseAuthorization();
        _app.MapControllers();
        await _app.StartAsync();
        var address = _app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.First();
        _client = new HttpClient { BaseAddress = new Uri(address) };
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
    }

    private const string Sync = "/api/projects/u1/p1/offline/observations/sync";
    private const string Bundle = "/api/projects/u1/p1/offline/populations/7/bundle";

    private static StringContent Json(string body) => new(body, Encoding.UTF8, "application/json");

    private static string Items(int count) =>
        JsonSerializer.Serialize(new
        {
            items = Enumerable.Range(0, count).Select(_ => new { clientId = Guid.NewGuid(), plantId = "a", traitId = 1, value = 1 }),
        });

    [Fact]
    public async Task Sync_and_bundle_answers_are_no_store()
    {
        var sync = await _client.PostAsync(Sync, Json(Items(2)));
        var bundle = await _client.GetAsync(Bundle);

        Assert.Equal(HttpStatusCode.OK, sync.StatusCode);
        Assert.Equal(HttpStatusCode.OK, bundle.StatusCode);
        foreach (var response in new[] { sync, bundle })
        {
            Assert.True(response.Headers.CacheControl!.NoStore);
        }
    }

    [Fact]
    public async Task Errors_and_misses_on_the_offline_routes_are_no_store_too()
    {
        var missing = await _client.GetAsync("/api/projects/u1/p1/offline/populations/8/bundle");
        var bad = await _client.PostAsync(Sync, Json(Items(0)));

        Assert.Equal(HttpStatusCode.NotFound, missing.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        Assert.True(missing.Headers.CacheControl!.NoStore);
        Assert.True(bad.Headers.CacheControl!.NoStore);
    }

    [Fact]
    public async Task Sync_refuses_zero_and_101_items_and_a_missing_body_with_400_before_the_service()
    {
        var none = await _client.PostAsync(Sync, Json(Items(0)));
        var tooMany = await _client.PostAsync(Sync, Json(Items(101)));
        var empty = await _client.PostAsync(Sync, Json("{}"));

        Assert.Equal(HttpStatusCode.BadRequest, none.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, tooMany.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
        _observations.Verify(o => o.SyncAsync(It.IsAny<string>(), It.IsAny<SyncObservationsRequest>()), Times.Never);
    }

    [Fact]
    public async Task Sync_takes_100_items()
    {
        var response = await _client.PostAsync(Sync, Json(Items(100)));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(100, json.RootElement.GetProperty("results").GetArrayLength());
    }

    [Fact]
    public async Task Sync_a_guid_that_is_not_one_is_400()
    {
        var response = await _client.PostAsync(Sync, Json("{\"items\":[{\"clientId\":\"nope\",\"plantId\":\"a\",\"traitId\":1}]}"));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Sync_a_body_over_128_KB_is_413_or_400_and_never_reaches_the_service()
    {
        var huge = "{\"items\":[{\"clientId\":\"" + Guid.NewGuid() + "\",\"plantId\":\"a\",\"traitId\":1,\"note\":\"" + new string('a', 140_000) + "\"}]}";

        var response = await _client.PostAsync(Sync, Json(huge));

        Assert.True(response.StatusCode is HttpStatusCode.RequestEntityTooLarge or HttpStatusCode.BadRequest);
        _observations.Verify(o => o.SyncAsync(It.IsAny<string>(), It.IsAny<SyncObservationsRequest>()), Times.Never);
    }

    [Fact]
    public async Task A_database_failure_in_the_sync_is_a_503_with_retry_after_never_a_refusal()
    {
        _observations.Setup(o => o.SyncAsync("p1", It.IsAny<SyncObservationsRequest>()))
            .ThrowsAsync(new PedigreeException(null, PedigreeCodes.WriteConflict, "Try again.", 503) { RetryAfterSeconds = 2 });

        var response = await _client.PostAsync(Sync, Json(Items(1)));

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("2", response.Headers.GetValues("Retry-After").Single());
        Assert.True(response.Headers.CacheControl!.NoStore);
    }

    [Fact]
    public async Task An_unexpected_failure_is_a_plain_500_with_no_detail()
    {
        _observations.Setup(o => o.SyncAsync("p1", It.IsAny<SyncObservationsRequest>()))
            .ThrowsAsync(new InvalidOperationException("connection string Host=secret"));

        var response = await _client.PostAsync(Sync, Json(Items(1)));
        var body = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
        Assert.DoesNotContain("secret", body);
    }

    [Fact]
    public async Task The_offline_budget_is_per_user_shared_by_sync_and_bundle_and_answers_429_with_retry_after()
    {
        HttpResponseMessage? limited = null;
        for (var i = 0; i < 9 && limited is null; i++)
        {
            var response = i % 2 == 0 ? await _client.GetAsync(Bundle) : await _client.PostAsync(Sync, Json(Items(1)));
            if (response.StatusCode == HttpStatusCode.TooManyRequests) limited = response;
        }

        Assert.NotNull(limited);
        Assert.True(limited!.Headers.Contains("Retry-After"));
        Assert.True(limited.Headers.CacheControl!.NoStore);
        _observations.Verify(o => o.SyncAsync("p1", It.IsAny<SyncObservationsRequest>()), Times.AtMost(3));
    }
}
