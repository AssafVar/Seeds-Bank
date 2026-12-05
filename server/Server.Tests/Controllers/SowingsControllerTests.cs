using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Routing;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Controllers;

// Status codes, answer shapes, attributes and limits of the sowing controller
// over a mocked service. (Ownership and routes: RouteSweepTests, SowingsOwnershipTests.)
public class SowingsControllerTests
{
    private static (SowingsController C, Mock<ISowingService> S) Build()
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        var service = new Mock<ISowingService>();
        var controller = new SowingsController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static bool Valid(object o) => Validator.TryValidateObject(o, new ValidationContext(o), new List<ValidationResult>(), true);

    private static T Prop<T>(object? value, string name) => (T)value!.GetType().GetProperty(name)!.GetValue(value)!;

    private static SowingRequest Request() => new()
    {
        ClientRequestId = Guid.NewGuid(), Season = "Spring",
        Items = new() { new SowingItemRequest { LotId = 1, Quantity = 5 } },
    };

    [Fact]
    public async Task Sow_is_201_and_a_replay_is_200()
    {
        var (c, s) = Build();
        s.SetupSequence(x => x.SowAsync("p1", It.IsAny<SowingRequest>()))
            .ReturnsAsync(new SowingDto { Id = 1, Replayed = false })
            .ReturnsAsync(new SowingDto { Id = 1, Replayed = true });

        Assert.Equal(201, Assert.IsType<ObjectResult>(await c.Sow("u1", "p1", Request())).StatusCode);
        Assert.Equal(200, Assert.IsType<OkObjectResult>(await c.Sow("u1", "p1", Request())).StatusCode);
    }

    [Fact]
    public async Task Preview_get_and_undo_map_to_200_204_and_404()
    {
        var (c, s) = Build();
        s.Setup(x => x.PreviewAsync("p1", It.IsAny<SowingPlanRequest>())).ReturnsAsync(new SowingPreviewDto());
        s.Setup(x => x.GetAsync("p1", 1)).ReturnsAsync(new SowingDto { Id = 1 });
        s.Setup(x => x.GetAsync("p1", 2)).ReturnsAsync((SowingDto?)null);
        s.Setup(x => x.UndoAsync("p1", 1)).ReturnsAsync(true);
        s.Setup(x => x.UndoAsync("p1", 2)).ReturnsAsync(false);

        Assert.IsType<OkObjectResult>(await c.Preview("u1", "p1", new SowingPlanRequest()));
        Assert.IsType<OkObjectResult>(await c.GetSowing("u1", "p1", 1));
        Assert.IsType<NotFoundResult>(await c.GetSowing("u1", "p1", 2));
        Assert.IsType<NoContentResult>(await c.Undo("u1", "p1", 1));
        Assert.IsType<NotFoundResult>(await c.Undo("u1", "p1", 2));
    }

    [Theory]
    [InlineData(PedigreeCodes.LotNotCounted, 409)]
    [InlineData(PedigreeCodes.OverSown, 409)]
    [InlineData(PedigreeCodes.ParentRemoved, 409)]
    [InlineData(PedigreeCodes.UndoBlocked, 409)]
    [InlineData(PedigreeCodes.BatchMismatch, 409)]
    [InlineData(PedigreeCodes.WriteConflict, 409)]
    [InlineData(PedigreeCodes.LotNotFound, 400)]
    [InlineData(PedigreeCodes.QuotaExceeded, 400)]
    public async Task Rule_errors_keep_message_field_and_code(string code, int status)
    {
        var (c, s) = Build();
        var ex = new PedigreeException("items[0].quantity", code, "Only 17 seeds left.", status);
        s.Setup(x => x.SowAsync("p1", It.IsAny<SowingRequest>())).ThrowsAsync(ex);
        s.Setup(x => x.UndoAsync("p1", 1)).ThrowsAsync(ex);

        foreach (var result in new[] { await c.Sow("u1", "p1", Request()), await c.Undo("u1", "p1", 1) })
        {
            var obj = Assert.IsType<ObjectResult>(result);
            Assert.Equal(status, obj.StatusCode);
            Assert.Equal(code, Prop<string>(obj.Value, "code"));
            Assert.Equal("Only 17 seeds left.", Prop<string>(obj.Value, "message"));
            Assert.Equal("items[0].quantity", Prop<string>(obj.Value, "field"));
            Assert.Null(obj.Value!.GetType().GetProperty("plantIds"));
        }
    }

    // ---- reflection over every action ----

    private static IEnumerable<MethodInfo> Actions() =>
        typeof(SowingsController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any());

    private static long SizeLimit(MethodInfo m)
    {
        var limit = m.GetCustomAttribute<RequestSizeLimitAttribute>()!;
        return (long)typeof(RequestSizeLimitAttribute).GetField("_bytes", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(limit)!;
    }

    [Fact]
    public void The_controller_has_exactly_the_four_actions_and_each_is_authorized_never_admin_only()
    {
        var type = typeof(SowingsController);
        Assert.Equal(new[] { "GetSowing", "Preview", "Sow", "Undo" }, Actions().Select(a => a.Name).OrderBy(n => n));
        Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => string.IsNullOrEmpty(a.Policy));
        Assert.DoesNotContain(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == "AdminOnly");
        Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.Equal("api/projects/{userId}/{projectId}/sowings", type.GetCustomAttribute<RouteAttribute>()!.Template);
        foreach (var action in Actions())
        {
            Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
            Assert.Null(action.GetCustomAttribute<AuthorizeAttribute>());
            var names = action.GetParameters().Select(p => p.Name).ToList();
            Assert.Equal(new[] { "userId", "projectId" }, names.Take(2));
        }
    }

    [Fact]
    public void Preview_sow_and_undo_spend_the_heavy_budget_and_a_body_has_a_64_KB_limit()
    {
        foreach (var action in Actions())
        {
            var filters = action.GetCustomAttributes<ServiceFilterAttribute>().Select(a => a.ServiceType).ToList();
            if (action.GetCustomAttributes().OfType<HttpGetAttribute>().Any())
            {
                Assert.Empty(filters);
                continue;
            }
            Assert.Equal(new[] { typeof(SeedHeavyRateLimitFilter) }, filters);
            if (action.GetParameters().Any(p => p.Name == "request")) Assert.Equal(65536, SizeLimit(action));
        }
    }

    private static readonly string[] Forbidden =
    {
        "ProjectId", "UserId", "IsSelf", "MotherPlantId", "FatherPlantId", "PlantIds", "SownCount", "PollinationId", "RowVersion",
        "PopulationId", "SowingItemId", "SowingId", "Kind", "Generation", "Total", "CreatedAt", "Mother", "Father",
    };

    [Fact]
    public void Request_types_cannot_carry_a_project_user_parent_population_total_or_sown_count()
    {
        foreach (var type in new[] { typeof(SowingPlanRequest), typeof(SowingRequest), typeof(SowingItemRequest) })
        {
            foreach (var property in type.GetProperties()) Assert.DoesNotContain(property.Name, Forbidden);
        }
    }

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowReadingFromString,
    };

    [Fact]
    public void Extra_json_properties_are_ignored_and_bad_numbers_do_not_bind()
    {
        var request = JsonSerializer.Deserialize<SowingRequest>(
            "{\"clientRequestId\":\"" + Guid.NewGuid() + "\",\"season\":\"Spring\",\"items\":[{\"lotId\":3,\"quantity\":7,\"sownCount\":99,\"projectId\":\"x\"}]," +
            "\"projectId\":\"other\",\"total\":5000,\"populationId\":4,\"motherPlantId\":\"m\",\"isSelf\":false}", Json)!;
        Assert.Equal(7, request.Items[0].Quantity);
        Assert.Equal(3, request.Items[0].LotId);

        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<SowingItemRequest>("{\"lotId\":1,\"quantity\":1.5}", Json));
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<SowingItemRequest>("{\"lotId\":1,\"quantity\":\"abc\"}", Json));
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<SowingItemRequest>("{\"lotId\":1,\"quantity\":99999999999}", Json));
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<SowingRequest>("{\"clientRequestId\":\"not-a-guid\"}", Json));
    }

    [Fact]
    public void The_dto_checks_items_quantity_season_and_the_request_id()
    {
        Assert.True(Valid(Request()));
        Assert.False(Valid(new SowingRequest { Season = "Spring", Items = Request().Items }));                                    // no request id
        var plan = Request();
        Assert.True(Valid(new SowingPlanRequest { Season = "Spring", Items = plan.Items }));                                      // the preview needs none
        Assert.False(Valid(new SowingPlanRequest { Items = plan.Items }));                                                       // no season
        Assert.False(Valid(new SowingPlanRequest { Season = "Spring", Items = new() }));
        Assert.False(Valid(new SowingPlanRequest { Season = "Spring", Items = null! }));
        Assert.False(Valid(new SowingPlanRequest { Season = "Spring", Items = Enumerable.Range(1, 51).Select(n => new SowingItemRequest { LotId = n, Quantity = 1 }).ToList() }));
        Assert.True(Valid(new SowingPlanRequest { Season = "Spring", Items = Enumerable.Range(1, 50).Select(n => new SowingItemRequest { LotId = n, Quantity = 1 }).ToList() }));
        Assert.False(Valid(new SowingItemRequest { LotId = 1, Quantity = 0 }));
        Assert.False(Valid(new SowingItemRequest { LotId = 1, Quantity = 1001 }));
        Assert.False(Valid(new SowingItemRequest { LotId = 1, Quantity = null }));
        Assert.False(Valid(new SowingItemRequest { LotId = null, Quantity = 1 }));
        Assert.True(Valid(new SowingItemRequest { LotId = 1, Quantity = 1000 }));
        Assert.False(Valid(new SowingPlanRequest { Season = new string('x', 21), Items = plan.Items }));
        Assert.False(Valid(new SowingPlanRequest { Season = "Spring", Items = plan.Items, NewLineName = new string('x', 101) }));
    }

    [Fact]
    public async Task Sow_preview_and_undo_share_one_heavy_budget_per_user()
    {
        var options = Microsoft.Extensions.Options.Options.Create(new RateLimitOptions { SeedHeavyPermitLimit = 2 });
        var limiter = new SeedHeavyRateLimiter(options);
        var filter = new SeedHeavyRateLimitFilter(limiter);
        // The same filter type guards all three, so three calls by one user spend one budget of two.
        foreach (var name in new[] { nameof(SowingsController.Preview), nameof(SowingsController.Sow), nameof(SowingsController.Undo) })
        {
            Assert.Contains(typeof(SowingsController).GetMethod(name)!.GetCustomAttributes<ServiceFilterAttribute>(), f => f.ServiceType == typeof(SeedHeavyRateLimitFilter));
        }
        await Task.CompletedTask;
        Assert.True(limiter.Acquire("u1").IsAcquired);
        Assert.True(limiter.Acquire("u1").IsAcquired);
        Assert.False(limiter.Acquire("u1").IsAcquired);
        Assert.True(limiter.Acquire("u2").IsAcquired);
        Assert.NotNull(filter);
    }
}
