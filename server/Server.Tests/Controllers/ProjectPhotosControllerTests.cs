using System.ComponentModel.DataAnnotations;
using System.Reflection;
using Microsoft.AspNetCore.Mvc;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Tests.Controllers;

// The batch-of-links route over a mocked service. (Routes, 400s and 429 on the real pipeline: PhotoDeliveryHostingTests;
// admin and cross-user: RouteSweepTests and PhotoRoutesAdminSweepTests.)
public class ProjectPhotosControllerTests
{
    private static (ProjectPhotosController C, Mock<IPlantPhotoService> S) Build()
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        var service = new Mock<IPlantPhotoService>();
        var controller = new ProjectPhotosController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static bool Valid(object o) => Validator.TryValidateObject(o, new ValidationContext(o), new List<ValidationResult>(), true);

    [Fact]
    public async Task The_batch_is_200_with_the_services_items()
    {
        var (c, s) = Build();
        var request = new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = "thumb" };
        var answer = new PhotoUrlsResponse { Items = { new PhotoUrlDto { PhotoId = request.PhotoIds[0], Url = "https://storage.test/x" } } };
        s.Setup(x => x.GetUrlsAsync("p1", request)).ReturnsAsync(answer);

        var result = Assert.IsType<OkObjectResult>(await c.GetUrls("u1", "p1", request));

        Assert.Same(answer, result.Value);
    }

    [Fact]
    public async Task A_rule_violation_is_the_message_field_code_shape()
    {
        var (c, s) = Build();
        s.Setup(x => x.GetUrlsAsync("p1", It.IsAny<PhotoUrlsRequest>()))
            .ThrowsAsync(new PedigreeException("size", PedigreeCodes.InvalidInput, "Size must be thumb or display."));

        var result = Assert.IsType<ObjectResult>(await c.GetUrls("u1", "p1", new PhotoUrlsRequest()));

        Assert.Equal(400, result.StatusCode);
        Assert.Equal(PedigreeCodes.InvalidInput, result.Value!.GetType().GetProperty("code")!.GetValue(result.Value));
    }

    [Fact]
    public async Task The_caller_and_the_project_are_checked_before_the_service_is_touched()
    {
        var (c, s) = Build();
        var request = new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = "thumb" };

        Assert.IsType<ForbidResult>(await c.GetUrls("u2", "p1", request));
        Assert.IsType<NotFoundResult>(await c.GetUrls("u1", "someone-elses", request));

        s.VerifyNoOtherCalls();
    }

    [Fact]
    public void The_request_allows_one_to_sixty_ids_and_only_thumb_or_display()
    {
        Assert.True(Valid(new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = "thumb" }));
        Assert.True(Valid(new PhotoUrlsRequest { PhotoIds = Enumerable.Range(0, 60).Select(_ => Guid.NewGuid()).ToArray(), Size = "display" }));
        Assert.False(Valid(new PhotoUrlsRequest { PhotoIds = Array.Empty<Guid>(), Size = "thumb" }));
        Assert.False(Valid(new PhotoUrlsRequest { PhotoIds = Enumerable.Range(0, 61).Select(_ => Guid.NewGuid()).ToArray(), Size = "thumb" }));
        Assert.False(Valid(new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() } }));
        Assert.False(Valid(new PhotoUrlsRequest { PhotoIds = new[] { Guid.NewGuid() }, Size = "full" }));
        Assert.False(Valid(new PhotoUrlsRequest { Size = "thumb" }));
    }

    [Fact]
    public void The_route_is_a_post_under_the_projects_photos_with_the_offline_limit_and_a_small_body_cap()
    {
        var method = typeof(ProjectPhotosController).GetMethod(nameof(ProjectPhotosController.GetUrls))!;

        Assert.Equal("urls", method.GetCustomAttribute<HttpPostAttribute>()!.Template);
        Assert.Equal("api/projects/{userId}/{projectId}/photos", typeof(ProjectPhotosController).GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.Equal(typeof(OfflineRateLimitFilter), method.GetCustomAttribute<ServiceFilterAttribute>()!.ServiceType);
        Assert.Equal(16_384L, ((Microsoft.AspNetCore.Http.Metadata.IRequestSizeLimitMetadata)method.GetCustomAttribute<RequestSizeLimitAttribute>()!).MaxRequestBodySize);
    }
}
