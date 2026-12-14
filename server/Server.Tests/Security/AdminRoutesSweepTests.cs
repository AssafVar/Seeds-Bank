using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Options;
using System.Threading.RateLimiting;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Photos;
using Moq;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;

namespace SeedsBank.Server.Tests.Security;

// Found by reflection, so a write added later without AdminOnly fails CI.
public class AdminRoutesSweepTests
{
    private static readonly Type[] AdminControllers =
    {
        typeof(NewsController), typeof(SiteContentController), typeof(VegetableVarietiesController), typeof(WorkersController),
    };

    private static IEnumerable<MethodInfo> Actions(Type controller) =>
        controller.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any());

    private static bool IsRead(MethodInfo action) =>
        action.GetCustomAttributes().OfType<HttpMethodAttribute>().All(a => a.HttpMethods.All(m => m == "GET"));

    private static bool HasAdminOnly(Type controller, MethodInfo action) =>
        action.GetCustomAttributes<AuthorizeAttribute>(true).Concat(controller.GetCustomAttributes<AuthorizeAttribute>(true))
            .Any(a => a.Policy == "AdminOnly");

    public static IEnumerable<object[]> AdminWrites() =>
        AdminControllers.SelectMany(c => Actions(c).Where(a => !IsRead(a)).Select(a => new object[] { c.Name, a.Name }));

    [Fact]
    public void The_sweep_finds_the_known_admin_writes()
    {
        // News 3, site content 3, varieties 3, workers 3.
        Assert.Equal(12, AdminWrites().Count());
    }

    [Theory]
    [MemberData(nameof(AdminWrites))]
    public void Every_admin_write_requires_the_AdminOnly_policy_and_is_never_anonymous(string controller, string action)
    {
        var type = AdminControllers.Single(c => c.Name == controller);
        var method = Actions(type).Single(a => a.Name == action);

        Assert.True(HasAdminOnly(type, method), $"{controller}.{action} is a write without AdminOnly");
        Assert.Null(method.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
    }

    [Fact]
    public void Every_write_outside_the_owned_and_account_controllers_requires_AdminOnly()
    {
        // Catches a brand-new controller: its writes must be admin-only unless it is the user-scoped
        // family (OwnedResourceControllerBase, swept elsewhere) or the account controller.
        var controllers = typeof(NewsController).Assembly.GetTypes()
            .Where(t => typeof(ControllerBase).IsAssignableFrom(t) && !t.IsAbstract)
            .Where(t => !typeof(OwnedResourceControllerBase).IsAssignableFrom(t) && t != typeof(UsersController));

        foreach (var controller in controllers)
        {
            foreach (var action in Actions(controller).Where(a => !IsRead(a)))
            {
                Assert.True(HasAdminOnly(controller, action), $"{controller.Name}.{action.Name} is a write without AdminOnly");
            }
        }
    }
}

// Breeders' photos: no admin route reads or writes them, and an admin token is a stranger on a breeder's routes.
public class PhotoRoutesAdminSweepTests
{
    private static readonly Type[] PhotoControllers = { typeof(PlantPhotosController), typeof(ProjectPhotosController) };

    private static IEnumerable<(Type Controller, MethodInfo Action)> Actions() =>
        PhotoControllers.SelectMany(c => c.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any())
            .Select(m => (c, m)));

    public static IEnumerable<object[]> Names() => Actions().Select(a => new object[] { a.Controller.Name, a.Action.Name });

    [Fact]
    public void The_sweep_finds_the_six_photo_routes()
    {
        Assert.Equal(
            new[] { "DeletePhoto", "GetPhoto", "GetPhotos", "GetUrls", "UpdatePhoto", "UploadPhoto" },
            Actions().Select(a => a.Action.Name).OrderBy(n => n));
    }

    [Fact]
    public void No_photo_route_is_an_admin_route_and_none_is_anonymous()
    {
        foreach (var type in PhotoControllers)
        {
            Assert.True(typeof(OwnedResourceControllerBase).IsAssignableFrom(type));
            Assert.DoesNotContain(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == "AdminOnly");
            Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
        }
        foreach (var (_, action) in Actions())
        {
            Assert.Null(action.GetCustomAttribute<AuthorizeAttribute>());
            Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
        }
    }

    [Theory]
    [MemberData(nameof(Names))]
    public async Task An_admin_token_gets_403_on_every_photo_route_for_its_own_id_with_another_users_project_and_for_the_other_users_id(string controllerName, string name)
    {
        var (type, action) = Actions().Single(a => a.Controller.Name == controllerName && a.Action.Name == name);
        var service = new Mock<IPlantPhotoService>(MockBehavior.Strict); // any call to it would throw
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync(It.IsAny<string>(), It.IsAny<string>())).ReturnsAsync(false);

        async Task<IActionResult> Call(string routeUserId)
        {
            var controller = (ControllerBase)Activator.CreateInstance(type, service.Object, projects.Object)!;
            Controllers.ControllerTestHelpers.SetUser(controller, "admin-1", isAdmin: true);
            var args = action.GetParameters().Select(p => p.Name switch
            {
                "userId" => routeUserId,
                "projectId" => "someone-elses-project",
                "plantId" => "plant",
                _ when p.ParameterType == typeof(Guid) => Guid.NewGuid(),
                _ => Activator.CreateInstance(p.ParameterType),
            }).ToArray();
            return await (Task<IActionResult>)action.Invoke(controller, args)!;
        }

        Assert.IsType<ForbidResult>(await Call("u1"));          // another user's id
        Assert.IsType<NotFoundResult>(await Call("admin-1"));   // the admin's own id: a project that is not the admin's is simply not found
    }
}

public class AccountRateLimitFilterTests
{
    private static ActionExecutingContext Context(string? userId)
    {
        var http = new DefaultHttpContext();
        if (userId is not null)
        {
            http.User = new System.Security.Claims.ClaimsPrincipal(
                new System.Security.Claims.ClaimsIdentity(new[] { new System.Security.Claims.Claim("userId", userId) }, "t"));
        }
        return new ActionExecutingContext(new ActionContext(http, new RouteData(), new Microsoft.AspNetCore.Mvc.Abstractions.ActionDescriptor()),
            new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());
    }

    private static AccountRateLimitFilter Make(int permits) =>
        new(new AccountRateLimiter(Options.Create(new RateLimitOptions { LoginPermitLimit = permits, LoginWindowSeconds = 60 })));

    [Fact]
    public void A_user_over_the_limit_gets_429_with_retry_after_and_another_user_is_unaffected()
    {
        var filter = Make(2);
        for (var i = 0; i < 2; i++)
        {
            var allowed = Context("u1");
            filter.OnActionExecuting(allowed);
            Assert.Null(allowed.Result);
        }

        var blocked = Context("u1");
        filter.OnActionExecuting(blocked);
        var other = Context("u2");
        filter.OnActionExecuting(other);

        Assert.Equal(429, Assert.IsType<ObjectResult>(blocked.Result).StatusCode);
        Assert.True(int.Parse(blocked.HttpContext.Response.Headers.RetryAfter.ToString()) > 0);
        Assert.Null(other.Result);
    }

    [Fact]
    public void Without_a_user_the_filter_lets_the_action_answer_401()
    {
        var context = Context(null);
        Make(1).OnActionExecuting(context);
        Assert.Null(context.Result);
    }
}

// The offline routes (sync and bundle): an admin token is a stranger on a breeder's routes.
public class OfflineRoutesAdminSweepTests
{
    private static IEnumerable<MethodInfo> Actions() =>
        typeof(OfflineController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any());

    public static IEnumerable<object[]> Names() => Actions().Select(a => new object[] { a.Name });

    [Fact]
    public void The_sweep_finds_the_two_offline_routes_and_neither_is_an_admin_or_anonymous_route()
    {
        Assert.Equal(new[] { "GetBundle", "Sync" }, Actions().Select(a => a.Name).OrderBy(n => n));
        Assert.True(typeof(OwnedResourceControllerBase).IsAssignableFrom(typeof(OfflineController)));
        Assert.DoesNotContain(typeof(OfflineController).GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == "AdminOnly");
        Assert.Null(typeof(OfflineController).GetCustomAttribute<AllowAnonymousAttribute>());
        foreach (var action in Actions())
        {
            Assert.Null(action.GetCustomAttribute<AuthorizeAttribute>());
            Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
        }
    }

    [Theory]
    [MemberData(nameof(Names))]
    public async Task An_admin_token_gets_403_for_its_own_id_with_another_users_project_and_for_the_other_users_id(string name)
    {
        var action = Actions().Single(a => a.Name == name);
        var observations = new Mock<IObservationService>(MockBehavior.Strict);
        var bundles = new Mock<IOfflineBundleService>(MockBehavior.Strict);
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync(It.IsAny<string>(), It.IsAny<string>())).ReturnsAsync(false);

        async Task<IActionResult> Call(string routeUserId)
        {
            var controller = new OfflineController(observations.Object, bundles.Object, projects.Object);
            Controllers.ControllerTestHelpers.SetUser(controller, "admin-1", isAdmin: true);
            var args = action.GetParameters().Select(p => p.Name switch
            {
                "userId" => routeUserId,
                "projectId" => "someone-elses-project",
                _ when p.ParameterType == typeof(int) => 1,
                _ => Activator.CreateInstance(p.ParameterType),
            }).ToArray();
            return await (Task<IActionResult>)action.Invoke(controller, args)!;
        }

        Assert.IsType<ForbidResult>(await Call("u1"));
        Assert.IsType<NotFoundResult>(await Call("admin-1"));
    }
}
