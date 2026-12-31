using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.EntityFrameworkCore;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Tests.Ai;
using SeedsBank.Server.Tests.Controllers;

namespace SeedsBank.Server.Tests.Security;

// Step 9, S3, R-S3-1: every AI run route. 401 for nobody, 403 when the route user is not the caller, 404 for a
// project that is not the caller's and for a plant or run that is not in it, no bypass for an admin; every rejection
// makes no row, calls no provider and reads no photo.
public class AiRunsOwnershipTests
{
    // A (u1/p1: a plant, a queued run) and B (u2/p2: a plant, a trait, a queued run).
    private sealed class World
    {
        public AiWorld W = null!;
        public string BUser = null!, BProject = null!;
        public PlantDto BPlant = null!;
        public Guid ARun, BRun;
    }

    private static async Task<World> NewAsync()
    {
        var w = await AiWorld.NewAsync();
        var b = await w.OtherUserAsync();
        var aRun = (await w.StartAsync())!;
        var bRun = (await w.StartAsync(b.Plant, user: b.User, project: b.Project))!;
        return new World { W = w, BUser = b.User, BProject = b.Project, BPlant = b.Plant, ARun = aRun.Id, BRun = bRun.Id };
    }

    private static AiRunsController Controller(World x, string caller, bool admin = false)
    {
        var c = new AiRunsController(x.W.Runs, x.W.S.Projects);
        ControllerTestHelpers.SetUser(c, caller, admin);
        return c;
    }

    private static async Task<string> SnapshotAsync(World x) =>
        System.Text.Json.JsonSerializer.Serialize(new
        {
            Runs = await x.W.Db.AiRuns.AsNoTracking().OrderBy(r => r.Id).Select(r => new { r.Id, r.Status, r.CancelRequested, r.FailedItems, r.QueuedAt }).ToListAsync(),
            Items = await x.W.Db.AiRunItems.AsNoTracking().OrderBy(i => i.Id).Select(i => new { i.Id, i.Status, i.Attempts }).ToListAsync(),
        });

    // Every route as a call (userId, projectId, plant, run) on a controller.
    private static readonly (string Name, Func<AiRunsController, string, string, string, Guid, Task<IActionResult>> Call)[] Routes =
    [
        ("start", (c, u, p, plant, _) => c.StartPlantSuggestions(u, p, plant, null, default)),
        ("start with traits", (c, u, p, plant, _) => c.StartPlantSuggestions(u, p, plant, new StartPlantSuggestionsRequest { TraitIds = [1] }, default)),
        ("latest", (c, u, p, plant, _) => c.GetLatestPlantRun(u, p, plant, default)),
        ("get", (c, u, p, _, run) => c.GetRun(u, p, run, default)),
        ("cancel", (c, u, p, _, run) => c.CancelRun(u, p, run, default)),
        ("retry", (c, u, p, _, run) => c.RetryFailed(u, p, run, default)),
    ];

    public static IEnumerable<object[]> RouteNames() => Routes.Select(r => new object[] { r.Name });

    private static Func<AiRunsController, string, string, string, Guid, Task<IActionResult>> Call(string name) => Routes.Single(r => r.Name == name).Call;

    [Theory, MemberData(nameof(RouteNames))]
    public async Task The_route_user_must_be_the_caller_403_for_another_breeder_and_for_an_admin(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);
        var calls = x.W.Client.Calls.Count;

        // B and an admin both use A's user id.
        Assert.IsType<ForbidResult>(await Call(route)(Controller(x, x.BUser), AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, x.ARun));
        Assert.IsType<ForbidResult>(await Call(route)(Controller(x, "admin-1", admin: true), AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, x.ARun));
        Assert.IsType<ForbidResult>(await Call(route)(Controller(x, AiWorld.User), x.BUser, x.BProject, x.BPlant.PlantId, x.BRun));

        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Equal(calls, x.W.Client.Calls.Count);
        Assert.Empty(x.W.S.Storage.OpenedKeys);
    }

    [Theory, MemberData(nameof(RouteNames))]
    public async Task A_project_that_is_not_the_callers_is_404_even_with_the_callers_own_user_id(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);

        Assert.IsType<NotFoundResult>(await Call(route)(Controller(x, x.BUser), x.BUser, AiWorld.Project, x.W.Plant.PlantId, x.ARun));
        Assert.IsType<NotFoundResult>(await Call(route)(Controller(x, "admin-1", admin: true), "admin-1", AiWorld.Project, x.W.Plant.PlantId, x.ARun));
        Assert.IsType<NotFoundResult>(await Call(route)(Controller(x, AiWorld.User), AiWorld.User, "no-such-project", x.W.Plant.PlantId, x.ARun));

        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
        Assert.Empty(x.W.S.Storage.OpenedKeys);
    }

    [Theory]
    [InlineData("start")]
    [InlineData("latest")]
    public async Task A_plant_of_another_project_or_a_missing_plant_is_404_with_the_same_answer(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);
        var a = Controller(x, AiWorld.User);

        var foreign = await Call(route)(a, AiWorld.User, AiWorld.Project, x.BPlant.PlantId, x.ARun);
        var missing = await Call(route)(a, AiWorld.User, AiWorld.Project, "no-such-plant", x.ARun);

        Assert.IsType<NotFoundResult>(foreign);
        Assert.IsType<NotFoundResult>(missing);
        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
    }

    [Theory]
    [InlineData("get")]
    [InlineData("cancel")]
    [InlineData("retry")]
    public async Task A_run_of_another_project_or_a_missing_run_is_404_and_nothing_changes(string route)
    {
        var x = await NewAsync();
        var before = await SnapshotAsync(x);
        var a = Controller(x, AiWorld.User);

        Assert.IsType<NotFoundResult>(await Call(route)(a, AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, x.BRun));
        Assert.IsType<NotFoundResult>(await Call(route)(a, AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, Guid.NewGuid()));

        Assert.Equal(before, await SnapshotAsync(x));
        Assert.Empty(x.W.Client.Calls);
    }

    [Fact]
    public async Task The_owner_gets_the_documented_answers()
    {
        var x = await NewAsync();
        var a = Controller(x, AiWorld.User);

        var get = Assert.IsType<OkObjectResult>(await a.GetRun(AiWorld.User, AiWorld.Project, x.ARun, default));
        Assert.Equal(x.ARun, Assert.IsType<AiRunDto>(get.Value).Id);
        var latest = Assert.IsType<OkObjectResult>(await a.GetLatestPlantRun(AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, default));
        Assert.Equal(x.ARun, Assert.IsType<AiRunDto>(latest.Value).Id);
        Assert.IsType<NoContentResult>(await a.GetLatestPlantRun(AiWorld.User, AiWorld.Project, (await x.W.S.FounderAsync(AiWorld.Project)).PlantId, default));
        Assert.IsType<NoContentResult>(await a.CancelRun(AiWorld.User, AiWorld.Project, x.ARun, default));

        var second = await x.W.S.FounderAsync(AiWorld.Project);
        await x.W.AddPhotoAsync(second);
        var accepted = Assert.IsType<ObjectResult>(await a.StartPlantSuggestions(AiWorld.User, AiWorld.Project, second.PlantId, new StartPlantSuggestionsRequest(), default));
        Assert.Equal(202, accepted.StatusCode);
        var run = Assert.IsType<AiRunDto>(accepted.Value);
        Assert.Equal((AiRunKinds.Plant, AiRunStatuses.Queued, second.PlantId), (run.Kind, run.Status, run.PlantId));
    }

    [Fact]
    public async Task Rule_violations_use_the_shared_error_shape_with_their_status_and_retry_after()
    {
        var x = await NewAsync();
        var a = Controller(x, AiWorld.User);
        var noPhoto = await x.W.S.FounderAsync(AiWorld.Project);

        var conflict = Assert.IsType<ObjectResult>(await a.StartPlantSuggestions(AiWorld.User, AiWorld.Project, noPhoto.PlantId, null, default));
        Assert.Equal(409, conflict.StatusCode);
        Assert.Equal(PedigreeCodes.NoPhotos, conflict.Value!.GetType().GetProperty("code")!.GetValue(conflict.Value));
        Assert.NotNull(conflict.Value.GetType().GetProperty("message")!.GetValue(conflict.Value));

        await x.W.Consent.SetAsync(AiWorld.User, false, 0, default);
        var refused = Assert.IsType<ObjectResult>(await a.StartPlantSuggestions(AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, null, default));
        Assert.Equal(403, refused.StatusCode);
        Assert.Equal(PedigreeCodes.AiConsentRequired, refused.Value!.GetType().GetProperty("code")!.GetValue(refused.Value));

        x.W.Options.Enabled = false;
        var off = Assert.IsType<ObjectResult>(await a.StartPlantSuggestions(AiWorld.User, AiWorld.Project, x.W.Plant.PlantId, null, default));
        Assert.Equal(503, off.StatusCode);
    }

    [Fact]
    public async Task A_full_queue_answers_429_with_retry_after()
    {
        var w = await AiWorld.NewAsync(o => o.MaxQueuedPlantRunsPerUser = 1);
        await w.StartAsync();
        var p = await w.S.FounderAsync(AiWorld.Project);
        await w.AddPhotoAsync(p);
        var c = new AiRunsController(w.Runs, w.S.Projects);
        ControllerTestHelpers.SetUser(c, AiWorld.User);

        var full = Assert.IsType<ObjectResult>(await c.StartPlantSuggestions(AiWorld.User, AiWorld.Project, p.PlantId, null, default));

        Assert.Equal(429, full.StatusCode);
        Assert.Equal("60", c.Response.Headers.RetryAfter.ToString());
    }

    // ---- 401 and rate limits ----

    [Fact]
    public void Every_route_needs_a_signed_in_user_and_none_is_admin_only_or_anonymous()
    {
        var type = typeof(AiRunsController);
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => string.IsNullOrEmpty(a.Policy) && string.IsNullOrEmpty(a.Roles));
        var actions = type.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any()).ToList();
        Assert.Equal(5, actions.Count);
        foreach (var action in actions)
        {
            Assert.Empty(action.GetCustomAttributes<AllowAnonymousAttribute>());
            Assert.DoesNotContain(action.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == "AdminOnly");
            // Starts with the route user and the project: the ownership gate needs both.
            Assert.Equal(["userId", "projectId"], action.GetParameters().Take(2).Select(p => p.Name));
        }
        Assert.Equal(
            ["api/projects/{userId}/{projectId}"],
            type.GetCustomAttributes<RouteAttribute>().Select(r => r.Template));
    }

    [Fact]
    public void Every_route_has_the_ai_rate_limit_and_starting_or_retrying_has_the_tighter_start_limit()
    {
        var type = typeof(AiRunsController);
        Assert.Contains(type.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiRateLimitFilter));
        foreach (var name in new[] { nameof(AiRunsController.StartPlantSuggestions), nameof(AiRunsController.RetryFailed) })
        {
            Assert.Contains(type.GetMethod(name)!.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiStartRateLimitFilter));
        }
        Assert.DoesNotContain(type.GetMethod(nameof(AiRunsController.GetRun))!.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiStartRateLimitFilter));
        Assert.Contains(type.GetMethod(nameof(AiRunsController.StartPlantSuggestions))!.GetCustomAttributes<RequestSizeLimitAttribute>(), a => true);
    }

    [Fact]
    public void The_start_budget_is_per_user_and_answers_429_with_retry_after()
    {
        var options = Microsoft.Extensions.Options.Options.Create(new RateLimitOptions { AiStartPermitLimit = 1 });
        var filter = new AiStartRateLimitFilter(new AiStartRateLimiter(options));

        Microsoft.AspNetCore.Mvc.Filters.ActionExecutingContext Ctx(string user)
        {
            var http = new Microsoft.AspNetCore.Http.DefaultHttpContext
            {
                User = new System.Security.Claims.ClaimsPrincipal(new System.Security.Claims.ClaimsIdentity(
                    [new System.Security.Claims.Claim(UserTokenValidator.UserIdClaim, user)], "Test")),
            };
            return new(new ActionContext(http, new Microsoft.AspNetCore.Routing.RouteData(), new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor()),
                new List<Microsoft.AspNetCore.Mvc.Filters.IFilterMetadata>(), new Dictionary<string, object?>(), new object());
        }

        filter.OnActionExecuting(Ctx("u1"));
        var blocked = Ctx("u1");
        filter.OnActionExecuting(blocked);

        Assert.Equal(429, Assert.IsType<ObjectResult>(blocked.Result).StatusCode);
        Assert.True(blocked.HttpContext.Response.Headers.ContainsKey("Retry-After"));
        var other = Ctx("u2");
        filter.OnActionExecuting(other);
        Assert.Null(other.Result);
    }
}
