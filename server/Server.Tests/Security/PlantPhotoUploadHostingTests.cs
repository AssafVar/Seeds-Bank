using System.Net;
using System.Net.Http.Headers;
using System.Security.Claims;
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
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Tests.Security;

// The real request pipeline on a Kestrel instance: the body cap of the upload route is enforced by
// the server itself and answered in our own shape, and the service is never reached.
public class PlantPhotoUploadHostingTests : IAsyncLifetime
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

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Production" });
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        builder.Logging.ClearProviders();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?> { ["AllowedHosts"] = "127.0.0.1" });
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        _photos.Setup(p => p.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadPhotoResult(new PlantPhotoDto { PhotoId = Guid.NewGuid(), PlantId = "plant1" }, true));
        builder.Services.AddSingleton(projects.Object);
        builder.Services.AddSingleton(_photos.Object);
        builder.Services.AddControllers().AddApplicationPart(typeof(PlantPhotosController).Assembly);
        builder.Services.AddAuthentication("Test").AddScheme<AuthenticationSchemeOptions, TestAuth>("Test", _ => { });
        builder.Services.AddAuthorization();
        builder.Services.AddSameOriginHosting(builder.Configuration);

        _app = builder.Build();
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

    private static MultipartFormDataContent Form(int fileBytes)
    {
        var form = new MultipartFormDataContent
        {
            { new StringContent(Guid.NewGuid().ToString()), "photoId" },
        };
        var file = new ByteArrayContent(new byte[fileBytes]);
        file.Headers.ContentType = new MediaTypeHeaderValue("image/jpeg");
        form.Add(file, "file", "big.jpg");
        return form;
    }

    private const string Route = "/api/projects/u1/p1/plants/plant1/photos";

    [Fact]
    public async Task A_body_of_about_9_MB_is_a_413_file_too_large_and_never_reaches_the_service()
    {
        // Expect: 100-continue, as a careful client sends for a big body: the server answers from the headers
        // alone instead of resetting the connection while the body is still going out.
        using var request = new HttpRequestMessage(HttpMethod.Post, Route) { Content = Form(9_000_000) };
        request.Headers.ExpectContinue = true;
        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal("file_too_large", json.RootElement.GetProperty("code").GetString());
        _photos.Verify(p => p.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task A_body_under_the_cap_reaches_the_service_and_is_201()
    {
        var response = await _client.PostAsync(Route, Form(1_000));

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        _photos.Verify(p => p.UploadAsync("p1", "u1", "plant1", It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()), Times.Once);
    }
}
