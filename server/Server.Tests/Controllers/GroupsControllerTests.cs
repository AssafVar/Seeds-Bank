using System.Reflection;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Controllers;

// Status codes and answer shapes of the groups controller over a mocked service. (Ownership and routes of both
// actions: RouteSweepTests and GroupsOwnershipTests; the rules: GroupServiceTests.)
public class GroupsControllerTests
{
    private static (GroupsController C, Mock<IGroupService> S) Build(bool owns = true)
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(owns);
        var service = new Mock<IGroupService>();
        var controller = new GroupsController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static object Prop(object? value, string name) => value!.GetType().GetProperty(name)!.GetValue(value)!;

    [Fact]
    public async Task GetGroups_returns_200_passes_the_traits_and_404_for_an_unknown_population()
    {
        var (c, s) = Build();
        var dto = new GroupsDto { PopulationId = 3 };
        s.Setup(x => x.GetGroupsAsync("p1", 3, "1,2")).ReturnsAsync(dto);
        s.Setup(x => x.GetGroupsAsync("p1", 4, It.IsAny<string?>())).ReturnsAsync((GroupsDto?)null);

        Assert.Same(dto, Assert.IsType<OkObjectResult>(await c.GetGroups("u1", "p1", 3, "1,2")).Value);
        Assert.IsType<NotFoundResult>(await c.GetGroups("u1", "p1", 4));
    }

    [Fact]
    public async Task GetGroupPlants_returns_200_passes_key_and_paging_and_404_for_an_unknown_population()
    {
        var (c, s) = Build();
        var page = new PagedResultDto<GroupPlantDto> { TotalCount = 1 };
        s.Setup(x => x.GetGroupPlantsAsync("p1", 3, "1", "unsure", 2, 25)).ReturnsAsync(page);
        s.Setup(x => x.GetGroupPlantsAsync("p1", 4, It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<int>(), It.IsAny<int>()))
            .ReturnsAsync((PagedResultDto<GroupPlantDto>?)null);

        Assert.Same(page, Assert.IsType<OkObjectResult>(await c.GetGroupPlants("u1", "p1", 3, "1", "unsure", 2, 25)).Value);
        Assert.IsType<NotFoundResult>(await c.GetGroupPlants("u1", "p1", 4, key: "unsure"));
    }

    [Fact]
    public async Task A_rule_violation_maps_to_the_shared_400_and_404_shapes()
    {
        var (c, s) = Build();
        s.Setup(x => x.GetGroupsAsync("p1", 3, "bad"))
            .ThrowsAsync(new PedigreeException("traitIds", PedigreeCodes.InvalidInput, "Send trait ids separated by commas."));
        s.Setup(x => x.GetGroupsAsync("p1", 3, "9"))
            .ThrowsAsync(new PedigreeException("traitIds", PedigreeCodes.TraitNotFound, "One of those traits was not found.", 404));

        var bad = Assert.IsType<ObjectResult>(await c.GetGroups("u1", "p1", 3, "bad"));
        var missing = Assert.IsType<ObjectResult>(await c.GetGroups("u1", "p1", 3, "9"));

        Assert.Equal((400, "invalid_input", "traitIds"), (bad.StatusCode, Prop(bad.Value, "code"), Prop(bad.Value, "field")));
        Assert.Equal((404, "trait_not_found"), (missing.StatusCode, Prop(missing.Value, "code")));
    }

    [Fact]
    public async Task The_gate_runs_first_and_the_service_is_not_called_for_a_foreign_project_or_route_user()
    {
        var (notOwned, s1) = Build(owns: false);
        var (c, s2) = Build();

        Assert.IsType<NotFoundResult>(await notOwned.GetGroups("u1", "p1", 3));
        Assert.IsType<NotFoundResult>(await notOwned.GetGroupPlants("u1", "p1", 3, key: "unsure"));
        Assert.IsType<ForbidResult>(await c.GetGroups("u2", "p1", 3));
        Assert.IsType<ForbidResult>(await c.GetGroupPlants("u2", "p1", 3, key: "unsure"));

        s1.VerifyNoOtherCalls();
        s2.VerifyNoOtherCalls();
    }

    [Fact]
    public void Both_routes_share_the_selection_rate_limit_and_write_nothing()
    {
        var filters = typeof(GroupsController).GetCustomAttributes<ServiceFilterAttribute>().Select(f => f.ServiceType);
        Assert.Contains(typeof(SelectionRateLimitFilter), filters);

        var actions = typeof(GroupsController).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly);
        Assert.All(actions, a => Assert.All(a.GetCustomAttributes(), attr =>
            Assert.False(attr is HttpPostAttribute or HttpPutAttribute or HttpDeleteAttribute or HttpPatchAttribute)));
    }
}
