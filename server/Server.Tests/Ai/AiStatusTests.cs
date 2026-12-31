using System.Reflection;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services.Ai;
using SeedsBank.Server.Tests.Controllers;

namespace SeedsBank.Server.Tests.Ai;

public class AiStatusTests
{
    private static AiStatusService Service(AiOptions o, IAiVisionClient client, TimeProvider? time = null)
    {
        var clock = time ?? new TestClock();
        var db = TestDbContextFactory.Create();
        var consent = new AiConsentService(db, Options.Create(o), clock);
        return new(Options.Create(o), client, clock, consent, db);
    }

    [Fact]
    public async Task With_AI_off_the_status_says_disabled_and_never_asks_the_provider()
    {
        var client = new Mock<IAiVisionClient>(MockBehavior.Strict);
        var s = await Service(new AiOptions(), client.Object).GetStatusAsync("u1", CancellationToken.None);

        Assert.False(s.Enabled);
        Assert.False(s.Reachable);
        Assert.False(s.Consent);
        Assert.Null(s.ConsentVersion);
        Assert.Equal(0, s.UsedToday);
        Assert.Equal(50, s.DailyLimit);
        Assert.Equal(1, s.RequiredVersion);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task With_AI_on_reachable_is_the_clients_answer(bool reachable)
    {
        var client = new Mock<IAiVisionClient>();
        client.Setup(c => c.IsReachableAsync(It.IsAny<CancellationToken>())).ReturnsAsync(reachable);
        var s = await Service(new AiOptions { Enabled = true, BaseUrl = "http://localhost:11435" }, client.Object)
            .GetStatusAsync("u1", CancellationToken.None);

        Assert.True(s.Enabled);
        Assert.Equal(reachable, s.Reachable);
    }

    [Fact]
    public async Task The_required_version_follows_the_host_and_the_reset_is_the_next_utc_midnight()
    {
        var client = new Mock<IAiVisionClient>();
        var s = await Service(new AiOptions { Enabled = true, BaseUrl = "https://gpu.example.com" }, client.Object)
            .GetStatusAsync("u1", CancellationToken.None);

        Assert.Equal(2, s.RequiredVersion);
        Assert.Equal(DateTimeKind.Utc, s.ResetsAt.Kind);
        Assert.Equal(TimeSpan.Zero, s.ResetsAt.TimeOfDay);
        Assert.True(s.ResetsAt > DateTime.UtcNow && s.ResetsAt <= DateTime.UtcNow.AddDays(1));
    }

    [Fact]
    public void The_status_body_has_no_host_version_or_model_fields()
    {
        var names = typeof(AiStatusDto).GetProperties().Select(p => p.Name).OrderBy(n => n).ToArray();
        Assert.Equal(new[] { "Consent", "ConsentVersion", "DailyLimit", "Enabled", "Reachable", "RequiredVersion", "ResetsAt", "UsedToday" }, names);
    }

    [Fact]
    public void The_controller_and_every_action_require_authentication()
    {
        Assert.NotNull(typeof(AiController).GetCustomAttribute<AuthorizeAttribute>());
        foreach (var m in typeof(AiController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly))
        {
            Assert.Null(m.GetCustomAttribute<AllowAnonymousAttribute>());
        }
        var status = typeof(AiController).GetMethod(nameof(AiController.GetStatus))!;
        Assert.Contains(status.GetCustomAttributes<ServiceFilterAttribute>(), a => a.ServiceType == typeof(AiRateLimitFilter));
    }

    [Fact]
    public async Task The_caller_is_the_claim_and_no_claim_gives_401()
    {
        var service = new Mock<IAiStatusService>();
        service.Setup(s => s.GetStatusAsync("u1", It.IsAny<CancellationToken>())).ReturnsAsync(new AiStatusDto { Enabled = true });
        var controller = new AiController(service.Object);

        ControllerTestHelpers.SetUser(controller, "u1");
        var ok = Assert.IsType<OkObjectResult>(await controller.GetStatus(CancellationToken.None));
        Assert.True(Assert.IsType<AiStatusDto>(ok.Value).Enabled);

        var anonymous = new AiController(service.Object)
        {
            ControllerContext = new ControllerContext { HttpContext = new Microsoft.AspNetCore.Http.DefaultHttpContext() },
        };
        Assert.IsType<UnauthorizedResult>(await anonymous.GetStatus(CancellationToken.None));
        service.Verify(s => s.GetStatusAsync(It.Is<string>(u => u != "u1"), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public void The_ai_budget_is_per_user_and_answers_429_with_retry_after()
    {
        var options = Options.Create(new RateLimitOptions { AiPermitLimit = 1 });
        var filter = new AiRateLimitFilter(new AiRateLimiter(options));

        ActionExecutingContext Ctx(string user)
        {
            var http = new Microsoft.AspNetCore.Http.DefaultHttpContext
            {
                User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(UserTokenValidator.UserIdClaim, user)], "Test")),
            };
            return new ActionExecutingContext(new ActionContext(http, new RouteData(), new ActionDescriptor()),
                new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());
        }

        filter.OnActionExecuting(Ctx("u1"));
        var blocked = Ctx("u1");
        filter.OnActionExecuting(blocked);
        Assert.Equal(429, Assert.IsType<ObjectResult>(blocked.Result).StatusCode);
        Assert.True(blocked.HttpContext.Response.Headers.ContainsKey("Retry-After"));

        var other = Ctx("u2");
        filter.OnActionExecuting(other);
        Assert.Null(other.Result);
        Assert.Equal(30, new RateLimitOptions().AiPermitLimit);
    }
}
