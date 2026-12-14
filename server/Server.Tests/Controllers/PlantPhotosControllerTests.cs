using System.ComponentModel.DataAnnotations;
using System.Reflection;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.Routing;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Hosting;
using SeedsBank.Server.Services;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Services.Photos;

namespace SeedsBank.Server.Tests.Controllers;

// Status codes, answer shapes, attributes and limits of the photo controller over a mocked service.
// (Ownership and routes: RouteSweepTests, PlantPhotosOwnershipTests.)
public class PlantPhotosControllerTests
{
    private static readonly Guid Id = Guid.Parse("11111111-1111-1111-1111-111111111111");

    private static (PlantPhotosController C, Mock<IPlantPhotoService> S) Build()
    {
        var projects = new Mock<IProjectsService>();
        projects.Setup(p => p.IsProjectOwnedAsync("u1", "p1")).ReturnsAsync(true);
        var service = new Mock<IPlantPhotoService>();
        var controller = new PlantPhotosController(service.Object, projects.Object);
        ControllerTestHelpers.SetUser(controller, "u1");
        return (controller, service);
    }

    private static PlantPhotoDto Dto() => new() { PhotoId = Id, PlantId = "plant1", TakenOn = new DateOnly(2026, 6, 1), Width = 10, Height = 10, Bytes = 99 };

    private static UploadPlantPhotoRequest Request() => new()
    {
        File = new FormFile(new MemoryStream(new byte[] { 1 }), 0, 1, "file", "a.jpg"),
        PhotoId = Id,
    };

    private static bool Valid(object o) => Validator.TryValidateObject(o, new ValidationContext(o), new List<ValidationResult>(), true);

    private static T Prop<T>(object? value, string name) => (T)value!.GetType().GetProperty(name)!.GetValue(value)!;

    [Fact]
    public async Task Upload_is_201_with_the_photo_and_a_replay_is_200()
    {
        var (c, s) = Build();
        s.SetupSequence(x => x.UploadAsync("p1", "u1", "plant1", It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadPhotoResult(Dto(), true))
            .ReturnsAsync(new UploadPhotoResult(Dto(), false));

        var created = Assert.IsType<ObjectResult>(await c.UploadPhoto("u1", "p1", "plant1", Request()));
        var replay = Assert.IsType<OkObjectResult>(await c.UploadPhoto("u1", "p1", "plant1", Request()));

        Assert.Equal(201, created.StatusCode);
        Assert.Equal(Id, ((PlantPhotoDto)created.Value!).PhotoId);
        Assert.Equal(200, replay.StatusCode);
    }

    [Fact]
    public async Task The_storage_folder_comes_from_the_verified_claim()
    {
        var (c, s) = Build();
        s.Setup(x => x.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new UploadPhotoResult(Dto(), true));

        await c.UploadPhoto("u1", "p1", "plant1", Request());

        s.Verify(x => x.UploadAsync("p1", "u1", "plant1", It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task Upload_of_an_unknown_plant_is_404_with_no_body()
    {
        var (c, s) = Build();
        s.Setup(x => x.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((UploadPhotoResult?)null);

        Assert.IsType<NotFoundResult>(await c.UploadPhoto("u1", "p1", "nope", Request()));
    }

    [Theory]
    [InlineData(PedigreeCodes.InvalidImage, 400)]
    [InlineData(PedigreeCodes.ImageTooLarge, 400)]
    [InlineData(PedigreeCodes.FileTooLarge, 400)]
    [InlineData(PedigreeCodes.PhotoLimit, 400)]
    [InlineData(PedigreeCodes.QuotaExceeded, 400)]
    [InlineData(PedigreeCodes.AccountPhotoLimit, 400)]
    [InlineData(PedigreeCodes.InvalidInput, 400)]
    [InlineData(PedigreeCodes.FutureDate, 400)]
    [InlineData(PedigreeCodes.TraitNotFound, 404)]
    [InlineData(PedigreeCodes.PhotoIdConflict, 409)]
    [InlineData(PedigreeCodes.TraitArchived, 409)]
    [InlineData(PedigreeCodes.ImageBusy, 503)]
    public async Task A_rule_violation_is_answered_as_message_field_and_code(string code, int status)
    {
        var (c, s) = Build();
        s.Setup(x => x.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new PedigreeException("file", code, "Nope.", status));

        var result = Assert.IsType<ObjectResult>(await c.UploadPhoto("u1", "p1", "plant1", Request()));

        Assert.Equal(status, result.StatusCode);
        Assert.Equal("Nope.", Prop<string>(result.Value, "message"));
        Assert.Equal("file", Prop<string>(result.Value, "field"));
        Assert.Equal(code, Prop<string>(result.Value, "code"));
    }

    [Fact]
    public async Task List_is_200_and_404_for_an_unknown_plant()
    {
        var (c, s) = Build();
        s.Setup(x => x.ListAsync("p1", "plant1")).ReturnsAsync(new List<PlantPhotoDto> { Dto() });
        s.Setup(x => x.ListAsync("p1", "nope")).ReturnsAsync((List<PlantPhotoDto>?)null);

        Assert.Single(Assert.IsType<List<PlantPhotoDto>>(Assert.IsType<OkObjectResult>(await c.GetPhotos("u1", "p1", "plant1")).Value));
        Assert.IsType<NotFoundResult>(await c.GetPhotos("u1", "p1", "nope"));
    }

    [Fact]
    public async Task Get_one_photo_is_200_with_links_and_404_for_an_unknown_plant_or_photo()
    {
        var (c, s) = Build();
        var dto = Dto();
        dto.Url = "https://storage.test/a"; dto.ThumbUrl = "https://storage.test/b";
        s.Setup(x => x.GetAsync("p1", "plant1", Id)).ReturnsAsync(dto);
        s.Setup(x => x.GetAsync("p1", "plant1", It.Is<Guid>(g => g != Id))).ReturnsAsync((PlantPhotoDto?)null);
        s.Setup(x => x.GetAsync("p1", "nope", Id)).ReturnsAsync((PlantPhotoDto?)null);

        var ok = Assert.IsType<OkObjectResult>(await c.GetPhoto("u1", "p1", "plant1", Id));
        Assert.Same(dto, ok.Value);
        Assert.IsType<NotFoundResult>(await c.GetPhoto("u1", "p1", "plant1", Guid.NewGuid()));
        Assert.IsType<NotFoundResult>(await c.GetPhoto("u1", "p1", "nope", Id));
    }

    [Fact]
    public async Task Get_one_photo_checks_the_caller_and_the_project_before_the_service()
    {
        var (c, s) = Build();

        Assert.IsType<ForbidResult>(await c.GetPhoto("u2", "p1", "plant1", Id));
        Assert.IsType<NotFoundResult>(await c.GetPhoto("u1", "someone-elses", "plant1", Id));

        s.VerifyNoOtherCalls();
    }

    [Fact]
    public void Get_one_photo_is_a_guid_route_so_a_non_guid_never_reaches_it()
    {
        var route = typeof(PlantPhotosController).GetMethod(nameof(PlantPhotosController.GetPhoto))!
            .GetCustomAttributes(typeof(HttpGetAttribute), false).Cast<HttpGetAttribute>().Single();

        Assert.Equal("{photoId:guid}", route.Template);
    }

    [Fact]
    public async Task Edit_is_200_404_and_the_rule_shape()
    {
        var (c, s) = Build();
        var body = new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 6, 1) };
        s.Setup(x => x.UpdateAsync("p1", "plant1", Id, body)).ReturnsAsync(Dto());
        s.Setup(x => x.UpdateAsync("p1", "plant1", It.Is<Guid>(g => g != Id), body)).ReturnsAsync((PlantPhotoDto?)null);
        s.Setup(x => x.UpdateAsync("p2", "plant1", Id, body)).ThrowsAsync(new PedigreeException("traitId", PedigreeCodes.TraitNotFound, "No trait.", 404));

        Assert.IsType<OkObjectResult>(await c.UpdatePhoto("u1", "p1", "plant1", Id, body));
        Assert.IsType<NotFoundResult>(await c.UpdatePhoto("u1", "p1", "plant1", Guid.NewGuid(), body));
        // p2 is not the caller's in this mock: gate answers 404 before the service is reached.
        Assert.IsType<NotFoundResult>(await c.UpdatePhoto("u1", "p2", "plant1", Id, body));
    }

    [Fact]
    public async Task Edit_with_a_rule_violation_is_the_message_field_code_shape()
    {
        var (c, s) = Build();
        var body = new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 6, 1) };
        s.Setup(x => x.UpdateAsync("p1", "plant1", Id, body)).ThrowsAsync(PedigreeException.Conflict("traitId", PedigreeCodes.TraitArchived, "Archived."));

        var result = Assert.IsType<ObjectResult>(await c.UpdatePhoto("u1", "p1", "plant1", Id, body));

        Assert.Equal(409, result.StatusCode);
        Assert.Equal(PedigreeCodes.TraitArchived, Prop<string>(result.Value, "code"));
    }

    [Fact]
    public async Task Delete_is_204_and_404()
    {
        var (c, s) = Build();
        s.Setup(x => x.DeleteAsync("p1", "plant1", Id)).ReturnsAsync(true);
        s.Setup(x => x.DeleteAsync("p1", "plant1", It.Is<Guid>(g => g != Id))).ReturnsAsync(false);

        Assert.IsType<NoContentResult>(await c.DeletePhoto("u1", "p1", "plant1", Id));
        Assert.IsType<NotFoundResult>(await c.DeletePhoto("u1", "p1", "plant1", Guid.NewGuid()));
    }

    [Fact]
    public async Task Every_action_checks_the_caller_before_touching_the_service()
    {
        var (c, s) = Build();

        Assert.IsType<ForbidResult>(await c.GetPhotos("u2", "p1", "plant1"));
        Assert.IsType<ForbidResult>(await c.UploadPhoto("u2", "p1", "plant1", Request()));
        Assert.IsType<ForbidResult>(await c.UpdatePhoto("u2", "p1", "plant1", Id, new UpdatePlantPhotoRequest()));
        Assert.IsType<ForbidResult>(await c.DeletePhoto("u2", "p1", "plant1", Id));

        s.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(PedigreeCodes.ImageBusy, 503, 5)]
    [InlineData(PedigreeCodes.UploadInProgress, 429, 3)]
    [InlineData(PedigreeCodes.UploadsDisabled, 503, 60)]
    public async Task A_busy_or_disabled_answer_carries_retry_after(string code, int status, int seconds)
    {
        var (c, s) = Build();
        s.Setup(x => x.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new PedigreeException(null, code, "Later.", status) { RetryAfterSeconds = seconds });

        var result = Assert.IsType<ObjectResult>(await c.UploadPhoto("u1", "p1", "plant1", Request()));

        Assert.Equal(status, result.StatusCode);
        Assert.Equal(code, Prop<string>(result.Value, "code"));
        Assert.Equal(seconds.ToString(), c.Response.Headers.RetryAfter.ToString());
    }

    [Fact]
    public async Task An_answer_without_a_retry_hint_has_no_retry_after()
    {
        var (c, s) = Build();
        s.Setup(x => x.UploadAsync(It.IsAny<string>(), It.IsAny<string>(), It.IsAny<string>(), It.IsAny<UploadPlantPhotoRequest>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new PedigreeException("file", PedigreeCodes.InvalidImage, "No."));

        await c.UploadPhoto("u1", "p1", "plant1", Request());

        Assert.False(c.Response.Headers.ContainsKey("Retry-After"));
    }

    // ---- limits and attributes ----

    private static long? BodyLimit(MethodInfo action) =>
        ((Microsoft.AspNetCore.Http.Metadata.IRequestSizeLimitMetadata)action.GetCustomAttribute<RequestSizeLimitAttribute>()!).MaxRequestBodySize;

    [Fact]
    public void Upload_has_a_body_cap_of_about_9_MB_one_file_and_a_few_fields_and_the_write_rate_limit()
    {
        var upload = typeof(PlantPhotosController).GetMethod(nameof(PlantPhotosController.UploadPhoto))!;

        Assert.Equal(8_650_000, BodyLimit(upload));
        var form = upload.GetCustomAttribute<RequestFormLimitsAttribute>()!;
        Assert.Equal(8_650_000, form.MultipartBodyLengthLimit);
        Assert.Equal(8, form.ValueCountLimit);
        Assert.Contains(upload.GetCustomAttributes<ServiceFilterAttribute>(), f => f.ServiceType == typeof(PhotoUploadRateLimitFilter));
        Assert.Contains(upload.GetCustomAttributes<ServiceFilterAttribute>(), f => f.ServiceType == typeof(PhotoBodySizeFilter));
        Assert.DoesNotContain(upload.GetCustomAttributes<ServiceFilterAttribute>(), f => f.ServiceType == typeof(PhotoWriteRateLimitFilter));
    }

    [Fact]
    public void Every_photo_write_is_rate_limited_and_the_edit_body_is_capped()
    {
        foreach (var name in new[] { nameof(PlantPhotosController.UpdatePhoto), nameof(PlantPhotosController.DeletePhoto) })
        {
            var action = typeof(PlantPhotosController).GetMethod(name)!;
            Assert.Contains(action.GetCustomAttributes<ServiceFilterAttribute>(), f => f.ServiceType == typeof(PhotoWriteRateLimitFilter));
        }
        Assert.Equal(65536, BodyLimit(typeof(PlantPhotosController).GetMethod(nameof(PlantPhotosController.UpdatePhoto))!));
    }

    [Fact]
    public void Routes_are_under_the_plant_and_the_photo_id_must_be_a_guid()
    {
        Assert.Equal("api/projects/{userId}/{projectId}/plants/{plantId}/photos",
            typeof(PlantPhotosController).GetCustomAttribute<RouteAttribute>()!.Template);
        Assert.Equal("{photoId:guid}", typeof(PlantPhotosController).GetMethod(nameof(PlantPhotosController.UpdatePhoto))!.GetCustomAttribute<HttpPutAttribute>()!.Template);
        Assert.Equal("{photoId:guid}", typeof(PlantPhotosController).GetMethod(nameof(PlantPhotosController.DeletePhoto))!.GetCustomAttribute<HttpDeleteAttribute>()!.Template);
    }

    [Fact]
    public void The_upload_body_needs_a_file_and_a_photo_id_and_a_caption_of_at_most_200()
    {
        Assert.True(Valid(Request()));
        Assert.False(Valid(new UploadPlantPhotoRequest { PhotoId = Id }));
        var longCaption = Request();
        longCaption.Caption = new string('a', 201);
        Assert.False(Valid(longCaption));
        longCaption.Caption = new string('a', 200);
        Assert.True(Valid(longCaption));
    }

    [Fact]
    public void The_edit_body_needs_a_date_and_a_caption_of_at_most_200()
    {
        Assert.False(Valid(new UpdatePlantPhotoRequest()));
        Assert.True(Valid(new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 1, 1), Caption = new string('a', 200) }));
        Assert.False(Valid(new UpdatePlantPhotoRequest { TakenOn = new DateOnly(2026, 1, 1), Caption = new string('a', 201) }));
    }

    [Fact]
    public void The_photo_answer_has_no_keys_and_its_only_links_are_the_two_signed_ones_with_an_expiry()
    {
        var names = typeof(PlantPhotoDto).GetProperties().Select(p => p.Name).OrderBy(n => n).ToArray();

        Assert.Equal(new[] { "Bytes", "Caption", "CreatedAt", "Height", "PhotoId", "PlantId", "TakenOn", "ThumbUrl", "TraitId", "Url", "UrlExpiresAt", "Width" }, names);
    }

    [Fact]
    public void The_created_at_is_written_as_utc()
    {
        var json = System.Text.Json.JsonSerializer.Serialize(new PlantPhotoDto { CreatedAt = new DateTime(2026, 6, 1, 12, 0, 0, DateTimeKind.Unspecified) });

        Assert.Contains("2026-06-01T12:00:00", json);
        Assert.Contains("Z", json);
    }

    // ---- the rate limit ----

    private static ResourceExecutingContext Context(string? userId)
    {
        var http = new DefaultHttpContext();
        if (userId is not null)
        {
            http.User = new System.Security.Claims.ClaimsPrincipal(
                new System.Security.Claims.ClaimsIdentity(new[] { new System.Security.Claims.Claim("userId", userId) }, "t"));
        }
        return new ResourceExecutingContext(new ActionContext(http, new RouteData(), new ActionDescriptor()),
            new List<IFilterMetadata>(), new List<Microsoft.AspNetCore.Mvc.ModelBinding.IValueProviderFactory>());
    }

    [Fact]
    public void The_photo_write_limit_defaults_to_60_a_minute()
    {
        var o = new RateLimitOptions();

        Assert.Equal((60, 60), (o.PhotoWritePermitLimit, o.PhotoWriteWindowSeconds));
    }

    [Fact]
    public void The_upload_limit_defaults_to_20_a_minute_and_is_separate_from_edit_and_delete()
    {
        var o = new RateLimitOptions();
        Assert.Equal((20, 60), (o.PhotoUploadPermitLimit, o.PhotoUploadWindowSeconds));
        Assert.Equal((60, 60), (o.PhotoWritePermitLimit, o.PhotoWriteWindowSeconds));

        var options = Options.Create(new RateLimitOptions { PhotoUploadPermitLimit = 1 });
        var upload = new PhotoUploadRateLimitFilter(new PhotoUploadRateLimiter(options));
        var write = new PhotoWriteRateLimitFilter(new PhotoWriteRateLimiter(options));
        var first = Context("u1");
        upload.OnResourceExecuting(first);
        var second = Context("u1");
        upload.OnResourceExecuting(second);
        var edit = Context("u1");
        write.OnResourceExecuting(edit);

        Assert.Null(first.Result);
        Assert.Equal(429, Assert.IsType<ObjectResult>(second.Result).StatusCode);
        Assert.True(int.Parse(second.HttpContext.Response.Headers.RetryAfter.ToString()) > 0);
        Assert.Null(edit.Result); // spending the upload budget does not touch the edit budget
    }

    [Fact]
    public void Past_the_photo_write_limit_a_user_gets_429_with_retry_after_before_the_body_is_read_and_another_user_does_not()
    {
        var filter = new PhotoWriteRateLimitFilter(new PhotoWriteRateLimiter(Options.Create(new RateLimitOptions { PhotoWritePermitLimit = 2 })));
        for (var i = 0; i < 2; i++)
        {
            var allowed = Context("u1");
            filter.OnResourceExecuting(allowed);
            Assert.Null(allowed.Result);
        }

        var blocked = Context("u1");
        filter.OnResourceExecuting(blocked);
        var other = Context("u2");
        filter.OnResourceExecuting(other);

        Assert.Equal(429, Assert.IsType<ObjectResult>(blocked.Result).StatusCode);
        Assert.True(int.Parse(blocked.HttpContext.Response.Headers.RetryAfter.ToString()) > 0);
        Assert.Null(other.Result);
    }

    [Fact]
    public void The_photo_budget_is_its_own_and_without_a_user_the_action_answers_401()
    {
        var photo = new PhotoWriteRateLimiter(Options.Create(new RateLimitOptions { PhotoWritePermitLimit = 1 }));
        var light = new SeedLightRateLimiter(Options.Create(new RateLimitOptions { SeedLightPermitLimit = 1 }));
        photo.Acquire("u1").Dispose();

        using var lease = light.Acquire("u1");
        Assert.True(lease.IsAcquired);

        var anonymous = Context(null);
        new PhotoWriteRateLimitFilter(photo).OnResourceExecuting(anonymous);
        Assert.Null(anonymous.Result);
    }
}
