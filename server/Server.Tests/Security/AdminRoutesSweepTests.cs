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
