using Microsoft.AspNetCore.Mvc;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Tests.Controllers;

// Status codes and answer shapes of the traits and observations controllers
// over mocked services. (Ownership and routes: RouteSweepTests.)
public class TraitControllersTests
{
    private static (TraitsController C, Mock<ITraitService> S) Traits(bool owns = true)
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(owns);
        var service = new Mock<ITraitService>();
        var controller = new TraitsController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static (ObservationsController C, Mock<IObservationService> S) Observations(bool owns = true)
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(owns);
        var service = new Mock<IObservationService>();
        var controller = new ObservationsController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static object Prop(object? value, string name) => value!.GetType().GetProperty(name)!.GetValue(value)!;

    // ---- traits ----

    [Fact]
    public async Task GetTraits_returns_200_and_passes_includeArchived()
    {
        var (c, s) = Traits();
        var list = new List<TraitDto> { new() { Id = 1, Name = "W" } };
        s.Setup(x => x.GetTraitsAsync("p1", true)).ReturnsAsync(list);

        Assert.Same(list, Assert.IsType<OkObjectResult>(await c.GetTraits("u1", "p1", true)).Value);
        s.Verify(x => x.GetTraitsAsync("p1", true), Times.Once);
    }

    [Fact]
    public async Task GetTrait_returns_200_or_404()
    {
        var (c, s) = Traits();
        s.Setup(x => x.GetTraitAsync("p1", 1)).ReturnsAsync(new TraitDto { Id = 1 });
        s.Setup(x => x.GetTraitAsync("p1", 2)).ReturnsAsync((TraitDto?)null);

        Assert.IsType<OkObjectResult>(await c.GetTrait("u1", "p1", 1));
        Assert.IsType<NotFoundResult>(await c.GetTrait("u1", "p1", 2));
    }

    [Fact]
    public async Task CreateTrait_returns_201()
    {
        var (c, s) = Traits();
        var dto = new TraitDto { Id = 5 };
        s.Setup(x => x.CreateAsync("p1", It.IsAny<CreateTraitRequest>())).ReturnsAsync(dto);

        var result = Assert.IsType<ObjectResult>(await c.CreateTrait("u1", "p1", new CreateTraitRequest { Name = "W", Type = "text" }));

        Assert.Equal(201, result.StatusCode);
        Assert.Same(dto, result.Value);
    }

    [Theory]
    [InlineData(400, "invalid_input", "name")]
    [InlineData(400, "too_many_traits", null)]
    [InlineData(409, "name_taken", "name")]
    public async Task CreateTrait_maps_rule_errors_to_message_field_code(int status, string code, string? field)
    {
        var (c, s) = Traits();
        s.Setup(x => x.CreateAsync("p1", It.IsAny<CreateTraitRequest>())).ThrowsAsync(new PedigreeException(field, code, "message", status));

        var result = Assert.IsType<ObjectResult>(await c.CreateTrait("u1", "p1", new CreateTraitRequest()));

        Assert.Equal(status, result.StatusCode);
        Assert.Equal("message", Prop(result.Value, "message"));
        Assert.Equal(code, Prop(result.Value, "code"));
        Assert.Equal(field, (string?)Prop(result.Value, "field") ?? null);
    }

    [Fact]
    public async Task UpdateTrait_returns_200_404_and_the_option_in_use_conflict()
    {
        var (c, s) = Traits();
        s.Setup(x => x.UpdateAsync("p1", 1, It.IsAny<UpdateTraitRequest>())).ReturnsAsync(new TraitDto { Id = 1 });
        s.Setup(x => x.UpdateAsync("p1", 2, It.IsAny<UpdateTraitRequest>())).ReturnsAsync((TraitDto?)null);
        s.Setup(x => x.UpdateAsync("p1", 3, It.IsAny<UpdateTraitRequest>())).ThrowsAsync(PedigreeException.Conflict("options", "option_in_use", "in use"));

        Assert.IsType<OkObjectResult>(await c.UpdateTrait("u1", "p1", 1, new UpdateTraitRequest()));
        Assert.IsType<NotFoundResult>(await c.UpdateTrait("u1", "p1", 2, new UpdateTraitRequest()));
        var conflict = Assert.IsType<ObjectResult>(await c.UpdateTrait("u1", "p1", 3, new UpdateTraitRequest()));
        Assert.Equal((409, "option_in_use"), (conflict.StatusCode, Prop(conflict.Value, "code")));
    }

    [Fact]
    public async Task SetTarget_returns_200_404_and_maps_rule_errors()
    {
        var (c, s) = Traits();
        s.Setup(x => x.SetTargetAsync("p1", 1, It.IsAny<TraitTargetRequest>())).ReturnsAsync(new TraitDto { Id = 1 });
        s.Setup(x => x.SetTargetAsync("p1", 2, It.IsAny<TraitTargetRequest>())).ReturnsAsync((TraitDto?)null);
        s.Setup(x => x.SetTargetAsync("p1", 3, It.IsAny<TraitTargetRequest>())).ThrowsAsync(new PedigreeException("cutMin", "invalid_input", "bad", 400));
        s.Setup(x => x.SetTargetAsync("p1", 4, It.IsAny<TraitTargetRequest>())).ThrowsAsync(new PedigreeException("desiredOptionId", "invalid_option", "no", 400));

        Assert.IsType<OkObjectResult>(await c.SetTarget("u1", "p1", 1, new TraitTargetRequest { Weight = 2 }));
        Assert.IsType<NotFoundResult>(await c.SetTarget("u1", "p1", 2, new TraitTargetRequest()));
        var bad = Assert.IsType<ObjectResult>(await c.SetTarget("u1", "p1", 3, new TraitTargetRequest()));
        Assert.Equal((400, "invalid_input", "cutMin"), (bad.StatusCode, Prop(bad.Value, "code"), Prop(bad.Value, "field")));
        var option = Assert.IsType<ObjectResult>(await c.SetTarget("u1", "p1", 4, new TraitTargetRequest()));
        Assert.Equal((400, "invalid_option"), (option.StatusCode, Prop(option.Value, "code")));
    }

    [Fact]
    public async Task SetTarget_is_refused_for_the_wrong_user_and_a_foreign_project_without_calling_the_service()
    {
        var (c, s) = Traits(owns: false);

        Assert.IsType<NotFoundResult>(await c.SetTarget("u1", "p1", 1, new TraitTargetRequest()));
        Assert.IsType<ForbidResult>(await c.SetTarget("u2", "p1", 1, new TraitTargetRequest()));
        s.Verify(x => x.SetTargetAsync(It.IsAny<string>(), It.IsAny<int>(), It.IsAny<TraitTargetRequest>()), Times.Never);
    }

    [Fact]
    public async Task DeleteTrait_answers_200_409_with_the_count_and_404()
    {
        var (c, s) = Traits();
        s.Setup(x => x.DeleteAsync("p1", 1, false)).ReturnsAsync(new DeleteTraitResult(DeleteTraitStatus.HasObservations, 4));
        s.Setup(x => x.DeleteAsync("p1", 1, true)).ReturnsAsync(new DeleteTraitResult(DeleteTraitStatus.Deleted, 4));
        s.Setup(x => x.DeleteAsync("p1", 2, It.IsAny<bool>())).ReturnsAsync(new DeleteTraitResult(DeleteTraitStatus.NotFound, 0));

        var conflict = Assert.IsType<ConflictObjectResult>(await c.DeleteTrait("u1", "p1", 1, false));
        Assert.Equal("has_observations", Prop(conflict.Value, "code"));
        Assert.Equal(4, Prop(conflict.Value, "observationCount"));
        Assert.Null(conflict.Value!.GetType().GetProperty("field")!.GetValue(conflict.Value));

        var ok = Assert.IsType<OkObjectResult>(await c.DeleteTrait("u1", "p1", 1, true));
        Assert.Equal(4, Assert.IsType<DeleteTraitResponse>(ok.Value).ObservationsDeleted);
        Assert.IsType<NotFoundResult>(await c.DeleteTrait("u1", "p1", 2, true));
    }

    [Fact]
    public async Task Trait_actions_do_not_reach_the_service_for_a_project_that_is_not_the_callers()
    {
        var (c, s) = Traits(owns: false);

        Assert.IsType<NotFoundResult>(await c.GetTraits("u1", "p1", false));
        Assert.IsType<NotFoundResult>(await c.CreateTrait("u1", "p1", new CreateTraitRequest()));
        Assert.IsType<NotFoundResult>(await c.DeleteTrait("u1", "p1", 1, true));
        s.VerifyNoOtherCalls();
    }

    // ---- observations ----

    [Fact]
    public async Task GetObservations_returns_the_page_or_404()
    {
        var (c, s) = Observations();
        var page = new PagedResultDto<ObservationDto> { Page = 1, PageSize = 25 };
        s.Setup(x => x.GetObservationsAsync("p1", "a", 3, 1, 25)).ReturnsAsync(page);
        s.Setup(x => x.GetObservationsAsync("p1", "missing", null, 1, 25)).ReturnsAsync((PagedResultDto<ObservationDto>?)null);

        Assert.Same(page, Assert.IsType<OkObjectResult>(await c.GetObservations("u1", "p1", "a", 3)).Value);
        Assert.IsType<NotFoundResult>(await c.GetObservations("u1", "p1", "missing", null));
    }

    [Fact]
    public async Task CreateObservations_returns_201_404_and_rule_errors()
    {
        var (c, s) = Observations();
        var created = new List<ObservationDto> { new() { Id = 1 } };
        s.Setup(x => x.CreateBatchAsync("p1", "a", It.IsAny<CreateObservationsRequest>())).ReturnsAsync(new CreateObservationsResult(created, false));
        s.Setup(x => x.CreateBatchAsync("p1", "missing", It.IsAny<CreateObservationsRequest>())).ReturnsAsync((CreateObservationsResult?)null);
        s.Setup(x => x.CreateBatchAsync("p1", "bad", It.IsAny<CreateObservationsRequest>()))
            .ThrowsAsync(new PedigreeException("items[0].value", PedigreeCodes.OutOfRange, "too big"));

        var ok = Assert.IsType<ObjectResult>(await c.CreateObservations("u1", "p1", "a", new CreateObservationsRequest()));
        Assert.Equal(201, ok.StatusCode);
        Assert.Same(created, ok.Value);
        Assert.IsType<NotFoundResult>(await c.CreateObservations("u1", "p1", "missing", new CreateObservationsRequest()));
        var bad = Assert.IsType<ObjectResult>(await c.CreateObservations("u1", "p1", "bad", new CreateObservationsRequest()));
        Assert.Equal((400, "out_of_range", "items[0].value"), (bad.StatusCode, Prop(bad.Value, "code"), Prop(bad.Value, "field")));
    }

    [Fact]
    public async Task CreateObservations_returns_200_when_every_item_was_a_replay()
    {
        var (c, s) = Observations();
        var stored = new List<ObservationDto> { new() { Id = 1, ClientId = Guid.NewGuid() } };
        s.Setup(x => x.CreateBatchAsync("p1", "a", It.IsAny<CreateObservationsRequest>())).ReturnsAsync(new CreateObservationsResult(stored, true));

        var ok = Assert.IsType<ObjectResult>(await c.CreateObservations("u1", "p1", "a", new CreateObservationsRequest()));
        Assert.Equal(200, ok.StatusCode);
        Assert.Same(stored, ok.Value);
    }

    [Fact]
    public async Task UpdateObservation_returns_200_404_and_409_for_an_archived_trait()
    {
        var (c, s) = Observations();
        s.Setup(x => x.UpdateAsync("p1", "a", 1, It.IsAny<UpdateObservationRequest>())).ReturnsAsync(new ObservationDto { Id = 1 });
        s.Setup(x => x.UpdateAsync("p1", "a", 2, It.IsAny<UpdateObservationRequest>())).ReturnsAsync((ObservationDto?)null);
        s.Setup(x => x.UpdateAsync("p1", "a", 3, It.IsAny<UpdateObservationRequest>())).ThrowsAsync(PedigreeException.Conflict("traitId", "trait_archived", "archived"));

        Assert.IsType<OkObjectResult>(await c.UpdateObservation("u1", "p1", "a", 1, new UpdateObservationRequest()));
        Assert.IsType<NotFoundResult>(await c.UpdateObservation("u1", "p1", "a", 2, new UpdateObservationRequest()));
        Assert.Equal(409, Assert.IsType<ObjectResult>(await c.UpdateObservation("u1", "p1", "a", 3, new UpdateObservationRequest())).StatusCode);
    }

    [Fact]
    public async Task DeleteObservation_returns_204_or_404()
    {
        var (c, s) = Observations();
        s.Setup(x => x.DeleteAsync("p1", "a", 1)).ReturnsAsync(true);
        s.Setup(x => x.DeleteAsync("p1", "a", 2)).ReturnsAsync(false);

        Assert.IsType<NoContentResult>(await c.DeleteObservation("u1", "p1", "a", 1));
        Assert.IsType<NotFoundResult>(await c.DeleteObservation("u1", "p1", "a", 2));
    }

    [Fact]
    public async Task Observation_actions_do_not_reach_the_service_for_a_project_that_is_not_the_callers()
    {
        var (c, s) = Observations(owns: false);

        Assert.IsType<NotFoundResult>(await c.GetObservations("u1", "p1", "a", null));
        Assert.IsType<NotFoundResult>(await c.CreateObservations("u1", "p1", "a", new CreateObservationsRequest()));
        Assert.IsType<NotFoundResult>(await c.UpdateObservation("u1", "p1", "a", 1, new UpdateObservationRequest()));
        Assert.IsType<NotFoundResult>(await c.DeleteObservation("u1", "p1", "a", 1));
        s.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task A_caller_with_another_users_id_in_the_route_gets_403_before_anything_else()
    {
        var (c, s) = Traits();
        ControllerTestHelpers.SetUser(c, "u2");

        Assert.IsType<ForbidResult>(await c.GetTraits("u1", "p1", false));
        s.VerifyNoOtherCalls();
    }
}
