using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Controllers;

// Status codes and answer shapes of the selection controller over a mocked
// service, and the per-user rate limit filter. (Ownership and routes of every
// action: RouteSweepTests; the rules: SelectionServiceTests.)
public class SelectionControllerTests
{
    private static (SelectionController C, Mock<ISelectionService> S) Build(bool owns = true)
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(owns);
        var service = new Mock<ISelectionService>();
        var controller = new SelectionController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static object Prop(object? value, string name) => value!.GetType().GetProperty(name)!.GetValue(value)!;

    [Fact]
    public async Task GetRanking_returns_200_passes_the_filters_and_404_for_an_unknown_population()
    {
        var (c, s) = Build();
        var dto = new RankingDto { PopulationId = 3 };
        s.Setup(x => x.GetRankingAsync("p1", 3, It.IsAny<RankingQuery>())).ReturnsAsync(dto);
        s.Setup(x => x.GetRankingAsync("p1", 4, It.IsAny<RankingQuery>())).ReturnsAsync((RankingDto?)null);

        var ok = Assert.IsType<OkObjectResult>(await c.GetRanking("u1", "p1", 3, 2, 25, "cut", "keep", "tag"));
        Assert.Same(dto, ok.Value);
        Assert.IsType<NotFoundResult>(await c.GetRanking("u1", "p1", 4));
        s.Verify(x => x.GetRankingAsync("p1", 3, new RankingQuery(2, 25, "cut", "keep", "tag")), Times.Once);
    }

    [Fact]
    public async Task GetRanking_maps_a_bad_filter_to_the_shared_400_shape()
    {
        var (c, s) = Build();
        s.Setup(x => x.GetRankingAsync("p1", 3, It.IsAny<RankingQuery>()))
            .ThrowsAsync(new PedigreeException("list", PedigreeCodes.InvalidInput, "The list is ranked or cut."));

        var bad = Assert.IsType<ObjectResult>(await c.GetRanking("u1", "p1", 3, list: "x"));

        Assert.Equal((400, "invalid_input", "list", "The list is ranked or cut."),
            (bad.StatusCode, Prop(bad.Value, "code"), Prop(bad.Value, "field"), Prop(bad.Value, "message")));
    }

    [Fact]
    public async Task SetDecision_returns_200_404_400_and_409()
    {
        var (c, s) = Build();
        var request = new SetDecisionRequest { Decision = "keep" };
        s.Setup(x => x.SetDecisionAsync("p1", 3, "a", request)).ReturnsAsync(new DecisionDto { PlantId = "a", Decision = "keep" });
        s.Setup(x => x.SetDecisionAsync("p1", 3, "gone", request)).ReturnsAsync((DecisionDto?)null);
        s.Setup(x => x.SetDecisionAsync("p1", 3, "bad", request)).ThrowsAsync(new PedigreeException("decision", PedigreeCodes.InvalidInput, "no"));
        s.Setup(x => x.SetDecisionAsync("p1", 3, "other", request))
            .ThrowsAsync(PedigreeException.Conflict("plantId", PedigreeCodes.PlantNotInPopulation, "no"));

        Assert.IsType<OkObjectResult>(await c.SetDecision("u1", "p1", 3, "a", request));
        Assert.IsType<NotFoundResult>(await c.SetDecision("u1", "p1", 3, "gone", request));
        Assert.Equal(400, Assert.IsType<ObjectResult>(await c.SetDecision("u1", "p1", 3, "bad", request)).StatusCode);
        var conflict = Assert.IsType<ObjectResult>(await c.SetDecision("u1", "p1", 3, "other", request));
        Assert.Equal((409, "plant_not_in_population", "plantId"), (conflict.StatusCode, Prop(conflict.Value, "code"), Prop(conflict.Value, "field")));
    }

    [Fact]
    public async Task ClearDecision_returns_204_404_and_409()
    {
        var (c, s) = Build();
        s.Setup(x => x.ClearDecisionAsync("p1", 3, "a")).ReturnsAsync(true);
        s.Setup(x => x.ClearDecisionAsync("p1", 3, "gone")).ReturnsAsync(false);
        s.Setup(x => x.ClearDecisionAsync("p1", 3, "other"))
            .ThrowsAsync(PedigreeException.Conflict("plantId", PedigreeCodes.PlantNotInPopulation, "no"));

        Assert.IsType<NoContentResult>(await c.ClearDecision("u1", "p1", 3, "a"));
        Assert.IsType<NotFoundResult>(await c.ClearDecision("u1", "p1", 3, "gone"));
        Assert.Equal(409, Assert.IsType<ObjectResult>(await c.ClearDecision("u1", "p1", 3, "other")).StatusCode);
    }

    [Fact]
    public async Task Bulk_returns_200_404_and_the_error_shapes()
    {
        var (c, s) = Build();
        var ok = new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = "a", Decision = "keep" } } };
        var missing = new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = "gone" } } };
        var dup = new BulkDecisionsRequest { Items = new() { new BulkDecisionItem { PlantId = "d" } } };
        s.Setup(x => x.BulkAsync("p1", 3, ok)).ReturnsAsync(new BulkDecisionsResultDto { Saved = 1 });
        s.Setup(x => x.BulkAsync("p1", 3, missing)).ReturnsAsync((BulkDecisionsResultDto?)null);
        s.Setup(x => x.BulkAsync("p1", 3, dup)).ThrowsAsync(new PedigreeException("items[0].plantId", PedigreeCodes.InvalidInput, "twice"));

        Assert.Equal(1, ((BulkDecisionsResultDto)Assert.IsType<OkObjectResult>(await c.BulkDecisions("u1", "p1", 3, ok)).Value!).Saved);
        Assert.IsType<NotFoundResult>(await c.BulkDecisions("u1", "p1", 3, missing));
        var bad = Assert.IsType<ObjectResult>(await c.BulkDecisions("u1", "p1", 3, dup));
        Assert.Equal((400, "items[0].plantId"), (bad.StatusCode, Prop(bad.Value, "field")));
    }

    [Fact]
    public async Task GetKept_returns_200_or_404()
    {
        var (c, s) = Build();
        s.Setup(x => x.GetKeptPageAsync("p1", 3, 1, 50)).ReturnsAsync(new PagedResultDto<KeptPlantDto>());
        s.Setup(x => x.GetKeptPageAsync("p1", 4, 1, 50)).ReturnsAsync((PagedResultDto<KeptPlantDto>?)null);

        Assert.IsType<OkObjectResult>(await c.GetKept("u1", "p1", 3));
        Assert.IsType<NotFoundResult>(await c.GetKept("u1", "p1", 4));
    }

    [Fact]
    public async Task Every_action_refuses_the_wrong_user_and_a_foreign_project_without_calling_the_service()
    {
        var (c, s) = Build(owns: false);
        var bulk = new BulkDecisionsRequest { Items = new() };
        var set = new SetDecisionRequest { Decision = "keep" };

        Assert.IsType<NotFoundResult>(await c.GetRanking("u1", "p1", 3));
        Assert.IsType<NotFoundResult>(await c.SetDecision("u1", "p1", 3, "a", set));
        Assert.IsType<NotFoundResult>(await c.ClearDecision("u1", "p1", 3, "a"));
        Assert.IsType<NotFoundResult>(await c.BulkDecisions("u1", "p1", 3, bulk));
        Assert.IsType<NotFoundResult>(await c.GetKept("u1", "p1", 3));
        Assert.IsType<ForbidResult>(await c.GetRanking("u2", "p1", 3));
        Assert.IsType<ForbidResult>(await c.BulkDecisions("u2", "p1", 3, bulk));
        s.VerifyNoOtherCalls();
    }

    [Fact]
    public void The_ranking_and_the_bulk_post_carry_the_rate_limit_and_the_bulk_post_a_size_limit()
    {
        var filterOn = new[] { nameof(SelectionController.GetRanking), nameof(SelectionController.BulkDecisions) };
        foreach (var method in typeof(SelectionController).GetMethods().Where(m => m.DeclaringType == typeof(SelectionController)))
        {
            var has = method.GetCustomAttributes(typeof(ServiceFilterAttribute), false)
                .Cast<ServiceFilterAttribute>().Any(a => a.ServiceType == typeof(SelectionRateLimitFilter));
            Assert.Equal(filterOn.Contains(method.Name), has);
        }
        var writeOn = new[] { nameof(SelectionController.SetDecision), nameof(SelectionController.ClearDecision) };
        foreach (var method in typeof(SelectionController).GetMethods().Where(m => m.DeclaringType == typeof(SelectionController)))
        {
            var has = method.GetCustomAttributes(typeof(ServiceFilterAttribute), false)
                .Cast<ServiceFilterAttribute>().Any(a => a.ServiceType == typeof(DecisionWriteRateLimitFilter));
            Assert.Equal(writeOn.Contains(method.Name), has);
        }
        Assert.Equal(524288, SizeLimit(nameof(SelectionController.BulkDecisions)));
        Assert.Equal(65536, SizeLimit(nameof(SelectionController.SetDecision)));
    }

    private static long SizeLimit(string action)
    {
        var limit = Assert.Single(typeof(SelectionController).GetMethod(action)!
            .GetCustomAttributes(typeof(RequestSizeLimitAttribute), false).Cast<RequestSizeLimitAttribute>());
        return (long)typeof(RequestSizeLimitAttribute)
            .GetField("_bytes", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance)!.GetValue(limit)!;
    }

    // ---- the per-user rate limit ----

    private static ActionExecutingContext Context(string? userId)
    {
        var http = new DefaultHttpContext();
        if (userId is not null)
        {
            http.User = new ClaimsPrincipal(new ClaimsIdentity(new[] { new Claim(UserTokenValidator.UserIdClaim, userId) }, "Test"));
        }
        return new ActionExecutingContext(new ActionContext(http, new RouteData(), new ActionDescriptor()),
            new List<IFilterMetadata>(), new Dictionary<string, object?>(), new object());
    }

    private static SelectionRateLimitFilter Filter(int permits) =>
        new(new SelectionRateLimiter(Options.Create(new RateLimitOptions { SelectionPermitLimit = permits, SelectionWindowSeconds = 60 })));

    [Fact]
    public void The_filter_answers_429_after_the_limit_and_one_user_does_not_throttle_another()
    {
        var filter = Filter(2);

        for (var i = 0; i < 2; i++)
        {
            var ok = Context("u1");
            filter.OnActionExecuting(ok);
            Assert.Null(ok.Result);
        }

        var blocked = Context("u1");
        filter.OnActionExecuting(blocked);
        var result = Assert.IsType<ObjectResult>(blocked.Result);
        Assert.Equal(429, result.StatusCode);
        Assert.Equal("message", result.Value!.GetType().GetProperties().Single().Name);
        Assert.True(blocked.HttpContext.Response.Headers.ContainsKey("Retry-After"));

        var other = Context("u2");
        filter.OnActionExecuting(other);
        Assert.Null(other.Result);
    }

    [Fact]
    public void The_write_budget_is_separate_and_looser_by_default()
    {
        var o = new RateLimitOptions();
        Assert.Equal(120, o.SelectionPermitLimit);
        Assert.Equal(300, o.DecisionWritePermitLimit);

        var options = Options.Create(new RateLimitOptions { SelectionPermitLimit = 1, DecisionWritePermitLimit = 2 });
        var ranking = new SelectionRateLimitFilter(new SelectionRateLimiter(options));
        var write = new DecisionWriteRateLimitFilter(new DecisionWriteRateLimiter(options));

        ranking.OnActionExecuting(Context("u1"));
        var rankingBlocked = Context("u1");
        ranking.OnActionExecuting(rankingBlocked);
        Assert.Equal(429, ((ObjectResult)rankingBlocked.Result!).StatusCode);

        // The write budget is untouched by the ranking budget, and has its own limit.
        for (var i = 0; i < 2; i++)
        {
            var ok = Context("u1");
            write.OnActionExecuting(ok);
            Assert.Null(ok.Result);
        }
        var writeBlocked = Context("u1");
        write.OnActionExecuting(writeBlocked);
        Assert.Equal(429, ((ObjectResult)writeBlocked.Result!).StatusCode);
        var other = Context("u2");
        write.OnActionExecuting(other);
        Assert.Null(other.Result);
    }

    [Fact]
    public void The_filter_leaves_an_anonymous_call_to_the_authorization_layer()
    {
        var filter = Filter(1);

        for (var i = 0; i < 3; i++)
        {
            var anonymous = Context(null);
            filter.OnActionExecuting(anonymous);
            Assert.Null(anonymous.Result);
        }
    }
}
