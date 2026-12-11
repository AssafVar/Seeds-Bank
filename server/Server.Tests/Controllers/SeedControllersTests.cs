using System.ComponentModel.DataAnnotations;
using System.Reflection;
using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Controllers;

// Status codes, answer shapes, attributes and limits of the seeds controllers
// over mocked services. (Ownership and routes: RouteSweepTests, SeedsOwnershipTests.)
public class SeedControllersTests
{
    private static (PollinationsController C, Mock<IPollinationService> S) Pollinations()
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        var service = new Mock<IPollinationService>();
        var controller = new PollinationsController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static (SeedLotsController C, Mock<ISeedLotService> S) Lots()
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        var service = new Mock<ISeedLotService>();
        var controller = new SeedLotsController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static bool Valid(object o) => Validator.TryValidateObject(o, new ValidationContext(o), new List<ValidationResult>(), true);

    private static T Prop<T>(object? value, string name) => (T)value!.GetType().GetProperty(name)!.GetValue(value)!;

    [Fact]
    public async Task Self_batch_is_201_and_a_replay_is_200()
    {
        var (c, s) = Pollinations();
        s.SetupSequence(x => x.SelfBatchAsync("p1", It.IsAny<SelfBatchRequest>()))
            .ReturnsAsync(new SelfBatchResultDto { Replayed = false })
            .ReturnsAsync(new SelfBatchResultDto { Replayed = true });

        Assert.Equal(201, Assert.IsType<ObjectResult>(await c.SelfBatch("u1", "p1", new SelfBatchRequest())).StatusCode);
        Assert.Equal(200, Assert.IsType<OkObjectResult>(await c.SelfBatch("u1", "p1", new SelfBatchRequest())).StatusCode);
    }

    [Fact]
    public async Task Cross_batch_is_201_and_a_replay_is_200_and_409_bodies_carry_pairs_or_plant_ids()
    {
        var (c, s) = Pollinations();
        s.SetupSequence(x => x.CrossBatchAsync("p1", It.IsAny<CrossBatchRequest>()))
            .ReturnsAsync(new SelfBatchResultDto { Replayed = false })
            .ReturnsAsync(new SelfBatchResultDto { Replayed = true })
            .ThrowsAsync(new PedigreeException("motherPlantIds", PedigreeCodes.AlreadyCrossed, "1 cross was already recorded.", 409)
            {
                Pairs = new[] { new RepeatedPairDto { MotherPlantId = "m", MotherTag = "M-1", FatherPlantId = "f", FatherTag = "F-1", LastPollinatedOn = new DateOnly(2026, 5, 1), Times = 2 } },
            })
            .ThrowsAsync(new PedigreeException("motherPlantIds", PedigreeCodes.NotKept, "1 plant is no longer kept.", 409) { PlantIds = new[] { "m" } })
            .ThrowsAsync(new PedigreeException("motherPlantIds", PedigreeCodes.SelfCross, "x") { PlantIds = new[] { "f" } });

        Assert.Equal(201, Assert.IsType<ObjectResult>(await c.CrossBatch("u1", "p1", new CrossBatchRequest())).StatusCode);
        Assert.Equal(200, Assert.IsType<OkObjectResult>(await c.CrossBatch("u1", "p1", new CrossBatchRequest())).StatusCode);
        var repeat = Assert.IsType<ObjectResult>(await c.CrossBatch("u1", "p1", new CrossBatchRequest()));
        Assert.Equal(409, repeat.StatusCode);
        Assert.Equal("already_crossed", Prop<string>(repeat.Value, "code"));
        Assert.Equal("motherPlantIds", Prop<string>(repeat.Value, "field"));
        var pair = Assert.Single(Prop<IReadOnlyList<RepeatedPairDto>>(repeat.Value, "pairs"));
        Assert.Equal("M-1", pair.MotherTag);
        var kept = Assert.IsType<ObjectResult>(await c.CrossBatch("u1", "p1", new CrossBatchRequest()));
        Assert.Equal(new[] { "m" }, Prop<IReadOnlyList<string>>(kept.Value, "plantIds"));
        Assert.Null(kept.Value!.GetType().GetProperty("pairs"));
        var self = Assert.IsType<ObjectResult>(await c.CrossBatch("u1", "p1", new CrossBatchRequest()));
        Assert.Equal(400, self.StatusCode);
        Assert.Equal("self_cross", Prop<string>(self.Value, "code"));
    }

    [Fact]
    public async Task The_new_actions_return_403_for_a_caller_who_is_not_the_route_user_and_never_reach_the_service()
    {
        var (c, s) = Pollinations();
        ControllerTestHelpers.SetUser(c, "u2");

        Assert.IsType<ForbidResult>(await c.CrossBatch("u1", "p1", new CrossBatchRequest()));
        Assert.IsType<ForbidResult>(await c.CrossPreview("u1", "p1", new CrossPreviewRequest()));
        Assert.IsType<ForbidResult>(await c.GetFatherCandidates("u1", "p1", new FatherCandidateQuery()));
        s.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task Cross_preview_and_father_candidates_are_200()
    {
        var (c, s) = Pollinations();
        s.Setup(x => x.CrossPreviewAsync("p1", It.IsAny<CrossPreviewRequest>())).ReturnsAsync(new CrossPreviewResultDto());
        s.Setup(x => x.GetFatherCandidatesAsync("p1", It.IsAny<FatherCandidateQuery>())).ReturnsAsync(new PagedResultDto<FatherCandidateDto>());

        Assert.IsType<OkObjectResult>(await c.CrossPreview("u1", "p1", new CrossPreviewRequest()));
        Assert.IsType<OkObjectResult>(await c.GetFatherCandidates("u1", "p1", new FatherCandidateQuery()));
    }

    [Fact]
    public void The_cross_dtos_require_the_father_the_mothers_the_batch_id_and_the_population_and_ignore_extra_json()
    {
        var ok = new CrossBatchRequest { FatherPlantId = "f", MotherPlantIds = new() { "m" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 };
        Assert.True(Valid(ok));
        Assert.False(Valid(new CrossBatchRequest { MotherPlantIds = new() { "m" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new CrossBatchRequest { FatherPlantId = "f", MotherPlantIds = new(), ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new CrossBatchRequest { FatherPlantId = "f", MotherPlantIds = Enumerable.Repeat("m", 501).ToList(), ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new CrossBatchRequest { FatherPlantId = "f", MotherPlantIds = new() { "m" }, ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new CrossBatchRequest { FatherPlantId = "f", MotherPlantIds = new() { "m" }, ClientBatchId = Guid.NewGuid() }));
        Assert.False(Valid(new CrossBatchRequest { FatherPlantId = new string('x', 256), MotherPlantIds = new() { "m" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new CrossPreviewRequest { MotherPlantIds = new() { "m" } }));

        var body = JsonSerializer.Deserialize<CrossBatchRequest>(
            "{\"fatherPlantId\":\"f\",\"motherPlantIds\":[\"m\"],\"clientBatchId\":\"" + Guid.NewGuid() + "\",\"expectKeepInPopulationId\":3,\"isSelf\":true,\"projectId\":\"zz\",\"batchId\":\"" + Guid.NewGuid() + "\"}", Json)!;
        Assert.Equal("f", body.FatherPlantId);
        Assert.Equal(new[] { "m" }, body.MotherPlantIds);
    }

    [Fact]
    public async Task Rule_errors_keep_message_field_code_and_name_plants_only_when_the_rule_does()
    {
        var (c, s) = Pollinations();
        s.Setup(x => x.SelfBatchAsync("p1", It.IsAny<SelfBatchRequest>()))
            .ThrowsAsync(new PedigreeException("plantIds", PedigreeCodes.AlreadySelfed, "1 plant was already selfed.", 409) { PlantIds = new[] { "a" } });
        var withPlants = Assert.IsType<ObjectResult>(await c.SelfBatch("u1", "p1", new SelfBatchRequest()));
        Assert.Equal(409, withPlants.StatusCode);
        Assert.Equal("already_selfed", Prop<string>(withPlants.Value, "code"));
        Assert.Equal(new[] { "a" }, Prop<IReadOnlyList<string>>(withPlants.Value, "plantIds"));

        s.Setup(x => x.UndoBatchAsync("p1", It.IsAny<Guid>())).ThrowsAsync(PedigreeException.Conflict(null, PedigreeCodes.HasLots, "m"));
        var plain = Assert.IsType<ObjectResult>(await c.UndoBatch("u1", "p1", Guid.NewGuid()));
        Assert.Null(plain.Value!.GetType().GetProperty("plantIds"));
        Assert.Equal(409, plain.StatusCode);
    }

    [Fact]
    public async Task Reads_and_deletes_map_to_200_204_and_404()
    {
        var (c, s) = Pollinations();
        s.Setup(x => x.GetAsync("p1", 1)).ReturnsAsync(new PollinationDto { Id = 1 });
        s.Setup(x => x.GetAsync("p1", 2)).ReturnsAsync((PollinationDto?)null);
        s.Setup(x => x.DeleteAsync("p1", 1, true, 2)).ReturnsAsync(SeedDeleteStatus.Deleted);
        s.Setup(x => x.DeleteAsync("p1", 2, false, null)).ReturnsAsync(SeedDeleteStatus.NotFound);
        s.Setup(x => x.UndoBatchAsync("p1", It.IsAny<Guid>())).ReturnsAsync(false);
        s.Setup(x => x.AddLotAsync("p1", 1, It.IsAny<SeedLotRequest>())).ReturnsAsync(new SeedLotDto { LotId = 9 });
        s.Setup(x => x.AddLotAsync("p1", 2, It.IsAny<SeedLotRequest>())).ReturnsAsync((SeedLotDto?)null);

        Assert.IsType<OkObjectResult>(await c.GetPollination("u1", "p1", 1));
        Assert.IsType<NotFoundResult>(await c.GetPollination("u1", "p1", 2));
        Assert.IsType<NoContentResult>(await c.DeletePollination("u1", "p1", 1, true, 2));
        Assert.IsType<NotFoundResult>(await c.DeletePollination("u1", "p1", 2));
        Assert.IsType<NotFoundResult>(await c.UndoBatch("u1", "p1", Guid.NewGuid()));
        Assert.Equal(201, Assert.IsType<ObjectResult>(await c.AddLot("u1", "p1", 1, new SeedLotRequest())).StatusCode);
        Assert.IsType<NotFoundResult>(await c.AddLot("u1", "p1", 2, new SeedLotRequest()));
    }

    [Fact]
    public async Task Lot_actions_map_to_200_204_and_404()
    {
        var (c, s) = Lots();
        s.Setup(x => x.GetAsync("p1", 1)).ReturnsAsync(new SeedLotDto());
        s.Setup(x => x.GetAsync("p1", 2)).ReturnsAsync((SeedLotDto?)null);
        s.Setup(x => x.UpdateAsync("p1", 2, It.IsAny<SeedLotUpdateRequest>())).ReturnsAsync((SeedLotDto?)null);
        s.Setup(x => x.DeleteAsync("p1", 1)).ReturnsAsync(true);
        s.Setup(x => x.DeleteAsync("p1", 2)).ReturnsAsync(false);
        s.Setup(x => x.SetCountsAsync("p1", It.IsAny<BulkCountsRequest>())).ThrowsAsync(PedigreeException.LotNotFound("items[0].lotId"));

        Assert.IsType<OkObjectResult>(await c.GetLot("u1", "p1", 1));
        Assert.IsType<NotFoundResult>(await c.GetLot("u1", "p1", 2));
        Assert.IsType<NotFoundResult>(await c.UpdateLot("u1", "p1", 2, new SeedLotUpdateRequest()));
        Assert.IsType<NoContentResult>(await c.DeleteLot("u1", "p1", 1));
        Assert.IsType<NotFoundResult>(await c.DeleteLot("u1", "p1", 2));
        var bad = Assert.IsType<ObjectResult>(await c.SetCounts("u1", "p1", new BulkCountsRequest()));
        Assert.Equal(400, bad.StatusCode);
        Assert.Equal("lot_not_found", Prop<string>(bad.Value, "code"));
    }

    // ---- reflection over every action ----

    private static readonly Type[] Controllers = { typeof(PollinationsController), typeof(SeedLotsController) };

    private static IEnumerable<MethodInfo> Actions(Type t) =>
        t.GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(m => m.GetCustomAttributes().OfType<HttpMethodAttribute>().Any());

    private static long SizeLimit(MethodInfo m)
    {
        var limit = m.GetCustomAttribute<RequestSizeLimitAttribute>()!;
        return (long)typeof(RequestSizeLimitAttribute).GetField("_bytes", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(limit)!;
    }

    [Fact]
    public void Every_action_is_authorized_never_admin_only_and_every_write_is_rate_limited()
    {
        var heavy = new[] { nameof(PollinationsController.SelfBatch), nameof(PollinationsController.CrossBatch), nameof(SeedLotsController.SetCounts) };
        foreach (var type in Controllers)
        {
            Assert.Contains(type.GetCustomAttributes<AuthorizeAttribute>(), a => string.IsNullOrEmpty(a.Policy));
            Assert.DoesNotContain(type.GetCustomAttributes<AuthorizeAttribute>(), a => a.Policy == "AdminOnly");
            Assert.Null(type.GetCustomAttribute<AllowAnonymousAttribute>());
            foreach (var action in Actions(type))
            {
                Assert.Null(action.GetCustomAttribute<AllowAnonymousAttribute>());
                Assert.Null(action.GetCustomAttribute<AuthorizeAttribute>());
                var isRead = action.GetCustomAttributes().OfType<HttpGetAttribute>().Any();
                var filters = action.GetCustomAttributes<ServiceFilterAttribute>().Select(a => a.ServiceType).ToList();
                if (isRead)
                {
                    Assert.Empty(filters);
                    continue;
                }
                var expected = heavy.Contains(action.Name) ? typeof(SeedHeavyRateLimitFilter) : typeof(SeedLightRateLimitFilter);
                Assert.Equal(new[] { expected }, filters);
                // A body (or the batch of 1,000 ids) has a size limit.
                if (action.GetParameters().Any(p => p.Name == "request"))
                {
                    var big = action.Name is nameof(PollinationsController.SelfBatch) or nameof(PollinationsController.CrossBatch) or nameof(PollinationsController.CrossPreview);
                    Assert.Equal(big ? 524288 : 65536, SizeLimit(action));
                }
            }
        }
    }

    [Fact]
    public void Every_action_starts_with_the_ownership_gate_parameters()
    {
        foreach (var action in Controllers.SelectMany(Actions))
        {
            var names = action.GetParameters().Select(p => p.Name).ToList();
            Assert.Equal("userId", names[0]);
            Assert.Equal("projectId", names[1]);
        }
    }

    private static readonly string[] Forbidden =
        { "ProjectId", "UserId", "IsSelf", "MotherPlantId", "FatherPlantId", "SownCount", "PollinationId", "RowVersion", "BatchId", "CreatedAt", "MotherRemovedTag", "FatherRemovedTag" };

    [Fact]
    public void Request_types_cannot_carry_a_project_user_parent_self_flag_or_sown_count()
    {
        var requests = typeof(SelfBatchRequest).Assembly.GetTypes()
            .Where(t => t.Namespace == "SeedsBank.Server.DTOs" && (t.Name.EndsWith("Request") || t == typeof(BulkCountItem)))
            .Where(t => t == typeof(SelfBatchRequest) || t == typeof(PollinationUpdateRequest) || t == typeof(SeedLotRequest)
                || t == typeof(SeedLotUpdateRequest) || t == typeof(BulkCountsRequest) || t == typeof(BulkCountItem))
            .ToList();
        Assert.Equal(6, requests.Count);
        foreach (var type in requests)
        {
            foreach (var property in type.GetProperties())
            {
                if (AllowedRequestProperties.Contains((type, property.Name))) continue;
                Assert.DoesNotContain(property.Name, Forbidden);
            }
        }
    }

    // The only forbidden names a request type may carry: a Harvest day item names the pollination
    // whose first lot it creates (the service checks it belongs to the route project).
    private static readonly (Type, string)[] AllowedRequestProperties = { (typeof(BulkCountItem), "PollinationId") };

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        NumberHandling = JsonNumberHandling.AllowReadingFromString,
    };

    [Fact]
    public void Extra_json_properties_are_ignored_and_bad_counts_do_not_bind()
    {
        var lot = JsonSerializer.Deserialize<SeedLotRequest>(
            "{\"seedCount\":12,\"projectId\":\"other\",\"sownCount\":99,\"pollinationId\":7,\"rowVersion\":5}", Json)!;
        Assert.Equal(12, lot.SeedCount);

        var batch = JsonSerializer.Deserialize<SelfBatchRequest>(
            "{\"plantIds\":[\"a\"],\"clientBatchId\":\"" + Guid.NewGuid() + "\",\"expectKeepInPopulationId\":3,\"isSelf\":false,\"motherPlantId\":\"x\",\"projectId\":\"zz\"}", Json)!;
        Assert.Equal(new[] { "a" }, batch.PlantIds);

        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<SeedLotRequest>("{\"seedCount\":1.5}", Json));
        Assert.Throws<JsonException>(() => JsonSerializer.Deserialize<SeedLotRequest>("{\"seedCount\":\"abc\"}", Json));
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(100001)]
    public void The_dto_range_refuses_a_count_out_of_bounds(int count)
    {
        Assert.False(Valid(new SeedLotRequest { SeedCount = count }));
        Assert.True(Valid(new SeedLotRequest { SeedCount = 100000 }));
        Assert.True(Valid(new SeedLotRequest { SeedCount = 0 }));
    }

    [Fact]
    public void The_dto_requires_the_keep_population_batch_id_and_version()
    {
        Assert.False(Valid(new SelfBatchRequest { PlantIds = new() { "a" }, ClientBatchId = Guid.NewGuid() }));
        Assert.False(Valid(new SelfBatchRequest { PlantIds = new() { "a" }, ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new SelfBatchRequest { PlantIds = new(), ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 }));
        Assert.True(Valid(new SelfBatchRequest { PlantIds = new() { "a" }, ClientBatchId = Guid.NewGuid(), ExpectKeepInPopulationId = 1 }));
        Assert.False(Valid(new SeedLotUpdateRequest()));
        Assert.True(Valid(new SeedLotUpdateRequest { Version = 1 }));
        Assert.False(Valid(new SeedLotRequest { Storage = new string('x', 101) }));
        Assert.False(Valid(new BulkCountsRequest { Items = new() }));
    }

    // ---- the two seed budgets ----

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

    [Fact]
    public void The_heavy_and_light_budgets_default_to_20_and_120_and_are_separate_from_every_other_budget()
    {
        var o = new RateLimitOptions();
        Assert.Equal((20, 60), (o.SeedHeavyPermitLimit, o.SeedHeavyWindowSeconds));
        Assert.Equal((120, 60), (o.SeedLightPermitLimit, o.SeedLightWindowSeconds));

        var options = Options.Create(new RateLimitOptions { SeedHeavyPermitLimit = 1, SeedLightPermitLimit = 2, SelectionPermitLimit = 1 });
        var heavy = new SeedHeavyRateLimitFilter(new SeedHeavyRateLimiter(options));
        var light = new SeedLightRateLimitFilter(new SeedLightRateLimiter(options));
        var selection = new SelectionRateLimitFilter(new SelectionRateLimiter(options));

        heavy.OnActionExecuting(Context("u1"));
        var blocked = Context("u1");
        heavy.OnActionExecuting(blocked);
        var result = Assert.IsType<ObjectResult>(blocked.Result);
        Assert.Equal(429, result.StatusCode);
        Assert.True(blocked.HttpContext.Response.Headers.ContainsKey("Retry-After"));

        // Light and selection budgets are untouched; another user is untouched.
        var ok = Context("u1");
        selection.OnActionExecuting(ok);
        Assert.Null(ok.Result);
        for (var i = 0; i < 2; i++)
        {
            var c = Context("u1");
            light.OnActionExecuting(c);
            Assert.Null(c.Result);
        }
        var lightBlocked = Context("u1");
        light.OnActionExecuting(lightBlocked);
        Assert.Equal(429, ((ObjectResult)lightBlocked.Result!).StatusCode);
        var other = Context("u2");
        heavy.OnActionExecuting(other);
        Assert.Null(other.Result);
    }

    [Theory]
    [InlineData(nameof(RateLimitOptions.SeedHeavyPermitLimit))]
    [InlineData(nameof(RateLimitOptions.SeedHeavyWindowSeconds))]
    [InlineData(nameof(RateLimitOptions.SeedLightPermitLimit))]
    [InlineData(nameof(RateLimitOptions.SeedLightWindowSeconds))]
    public void The_seed_limit_options_are_validated(string property)
    {
        var options = new RateLimitOptions();
        typeof(RateLimitOptions).GetProperty(property)!.SetValue(options, 0);
        Assert.False(Valid(options));
        Assert.True(Valid(new RateLimitOptions()));
    }
}
