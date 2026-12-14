using Microsoft.AspNetCore.Mvc;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using System.Reflection;

namespace SeedsBank.Server.Tests.Controllers;

// Ownership order, status codes and attributes of the offline routes over mocked services.
public class OfflineControllerTests
{
    private static (OfflineController C, Mock<IObservationService> O, Mock<IOfflineBundleService> B) Build(bool owns = true, string caller = "u1")
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(owns);
        var observations = new Mock<IObservationService>(MockBehavior.Strict);
        var bundles = new Mock<IOfflineBundleService>(MockBehavior.Strict);
        var controller = new OfflineController(observations.Object, bundles.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, caller);
        return (controller, observations, bundles);
    }

    [Fact]
    public async Task Another_users_id_is_403_before_any_service_runs_for_both_routes()
    {
        var (c, _, _) = Build(caller: "u2");

        Assert.IsType<ForbidResult>(await c.Sync("u1", "p1", new SyncObservationsRequest()));
        Assert.IsType<ForbidResult>(await c.GetBundle("u1", "p1", 1));
    }

    [Fact]
    public async Task An_admin_gets_no_bypass()
    {
        var projects = new Mock<IProjectsService>();
        var controller = new OfflineController(new Mock<IObservationService>(MockBehavior.Strict).Object, new Mock<IOfflineBundleService>(MockBehavior.Strict).Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "admin-1", isAdmin: true);

        Assert.IsType<ForbidResult>(await controller.Sync("u1", "p1", new SyncObservationsRequest()));
        Assert.IsType<ForbidResult>(await controller.GetBundle("u1", "p1", 1));
    }

    [Fact]
    public async Task A_project_of_someone_else_is_404_before_any_service_runs()
    {
        var (c, _, _) = Build(owns: false);

        Assert.IsType<NotFoundResult>(await c.Sync("u1", "p1", new SyncObservationsRequest()));
        Assert.IsType<NotFoundResult>(await c.GetBundle("u1", "p1", 1));
    }

    [Fact]
    public async Task Sync_returns_200_with_the_results_even_when_items_were_refused()
    {
        var (c, o, _) = Build();
        var answer = new SyncObservationsResponse { Results = { new SyncObservationResult { Status = "rejected", Code = "plant_not_found" } } };
        o.Setup(x => x.SyncAsync("p1", It.IsAny<SyncObservationsRequest>())).ReturnsAsync(answer);

        var ok = Assert.IsType<OkObjectResult>(await c.Sync("u1", "p1", new SyncObservationsRequest()));

        Assert.Same(answer, ok.Value);
    }

    [Fact]
    public async Task Sync_envelope_errors_are_400_and_a_busy_database_is_503_with_retry_after()
    {
        var (c, o, _) = Build();
        o.SetupSequence(x => x.SyncAsync("p1", It.IsAny<SyncObservationsRequest>()))
            .ThrowsAsync(new PedigreeException("items", PedigreeCodes.InvalidInput, "bad"))
            .ThrowsAsync(new PedigreeException(null, PedigreeCodes.WriteConflict, "later", 503) { RetryAfterSeconds = 2 });

        var bad = Assert.IsType<ObjectResult>(await c.Sync("u1", "p1", new SyncObservationsRequest()));
        var busy = Assert.IsType<ObjectResult>(await c.Sync("u1", "p1", new SyncObservationsRequest()));

        Assert.Equal(400, bad.StatusCode);
        Assert.Equal(503, busy.StatusCode);
        Assert.Equal("2", c.Response.Headers.RetryAfter.ToString());
    }

    [Fact]
    public async Task Bundle_returns_200_or_404_and_passes_the_paging()
    {
        var (c, _, b) = Build();
        var bundle = new OfflineBundleDto { ProjectId = "p1" };
        b.Setup(x => x.GetBundleAsync("p1", 3, 2, 100)).ReturnsAsync(bundle);
        b.Setup(x => x.GetBundleAsync("p1", 9, 1, 500)).ReturnsAsync((OfflineBundleDto?)null);

        Assert.Same(bundle, Assert.IsType<OkObjectResult>(await c.GetBundle("u1", "p1", 3, 2, 100)).Value);
        Assert.IsType<NotFoundResult>(await c.GetBundle("u1", "p1", 9));
    }

    [Fact]
    public void Both_routes_are_rate_limited_authorised_and_the_sync_is_capped_at_128_KB()
    {
        foreach (var name in new[] { nameof(OfflineController.Sync), nameof(OfflineController.GetBundle) })
        {
            var method = typeof(OfflineController).GetMethod(name)!;
            Assert.Contains(method.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(OfflineRateLimitFilter));
        }
        var limit = typeof(OfflineController).GetMethod(nameof(OfflineController.Sync))!.GetCustomAttribute<RequestSizeLimitAttribute>()!;
        Assert.Equal(131_072L, (long)typeof(RequestSizeLimitAttribute).GetField("_bytes", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(limit)!);
        Assert.NotNull(typeof(OfflineController).GetCustomAttribute<Microsoft.AspNetCore.Authorization.AuthorizeAttribute>());
    }
}
