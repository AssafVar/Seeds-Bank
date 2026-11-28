using Microsoft.AspNetCore.Mvc;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Controllers;

public class HomeControllerTests
{
    private static (HomeController Controller, Mock<IHomeService> Service) Build(string callerId, bool isAdmin = false)
    {
        var service = new Mock<IHomeService>();
        service.Setup(s => s.GetSummaryAsync(It.IsAny<string>())).ReturnsAsync(new HomeSummaryDto { ProjectCount = 2 });
        var controller = new HomeController(service.Object);
        ControllerTestHelpers.SetUser(controller, callerId, isAdmin);
        return (controller, service);
    }

    [Fact]
    public async Task Owner_gets_200_with_the_summary()
    {
        var (controller, service) = Build("u1");

        var result = await controller.GetSummary("u1");

        var ok = Assert.IsType<OkObjectResult>(result);
        Assert.Equal(2, Assert.IsType<HomeSummaryDto>(ok.Value).ProjectCount);
        service.Verify(s => s.GetSummaryAsync("u1"), Times.Once);
    }

    [Fact]
    public async Task Another_caller_gets_403_and_the_service_is_never_called()
    {
        var (controller, service) = Build("u2");

        var result = await controller.GetSummary("u1");

        Assert.IsType<ForbidResult>(result);
        service.Verify(s => s.GetSummaryAsync(It.IsAny<string>()), Times.Never);
    }

    [Fact]
    public async Task Admin_with_their_own_id_gets_200()
    {
        var (controller, service) = Build("admin-1", isAdmin: true);

        var result = await controller.GetSummary("admin-1");

        Assert.IsType<OkObjectResult>(result);
        service.Verify(s => s.GetSummaryAsync("admin-1"), Times.Once);
    }

    [Fact]
    public async Task Admin_with_another_users_id_gets_403()
    {
        var (controller, service) = Build("admin-1", isAdmin: true);

        var result = await controller.GetSummary("u1");

        Assert.IsType<ForbidResult>(result);
        service.Verify(s => s.GetSummaryAsync(It.IsAny<string>()), Times.Never);
    }
}
