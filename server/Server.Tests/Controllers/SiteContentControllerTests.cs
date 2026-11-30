using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Moq;
using SeedsBank.Server.Controllers;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Services;

namespace SeedsBank.Server.Tests.Controllers;

public class SiteContentControllerTests
{
    [Fact]
    public async Task GetSiteContent_returns_ok_with_the_content()
    {
        var service = new Mock<ISiteContentService>();
        service.Setup(s => s.GetSiteContentAsync()).ReturnsAsync(new SiteContentDto { Description = "About us" });
        var controller = new SiteContentController(service.Object);

        var result = await controller.GetSiteContent();

        Assert.IsType<OkObjectResult>(result);
    }

    [Fact]
    public async Task UpdateSiteContent_returns_ok()
    {
        var service = new Mock<ISiteContentService>();
        var controller = new SiteContentController(service.Object);

        var result = await controller.UpdateSiteContent(new UpdateSiteContentRequest { Description = "New copy" });

        Assert.IsType<OkResult>(result);
        service.Verify(s => s.UpdateSiteContentAsync(It.Is<UpdateSiteContentRequest>(r => r.Description == "New copy")), Times.Once);
    }

    [Fact]
    public async Task AddGalleryImage_returns_ok_with_the_uploaded_image()
    {
        var service = new Mock<ISiteContentService>();
        var file = new Mock<IFormFile>();
        service.Setup(s => s.AddGalleryImageAsync(file.Object, "Garden")).ReturnsAsync(new GalleryImageDto { Id = 1, Url = "/uploads/gallery/a.jpg" });
        var controller = new SiteContentController(service.Object);

        var result = await controller.AddGalleryImage(new UploadGalleryImageRequest { File = file.Object, Caption = "Garden" });

        Assert.IsType<OkObjectResult>(result);
    }

    [Fact]
    public async Task AddGalleryImage_returns_bad_request_for_an_unsupported_file_type()
    {
        var service = new Mock<ISiteContentService>();
        var file = new Mock<IFormFile>();
        service.Setup(s => s.AddGalleryImageAsync(file.Object, null)).ThrowsAsync(new ArgumentException("Unsupported file type."));
        var controller = new SiteContentController(service.Object);

        var result = await controller.AddGalleryImage(new UploadGalleryImageRequest { File = file.Object });

        Assert.IsType<BadRequestObjectResult>(result);
    }

    [Fact]
    public async Task DeleteGalleryImage_returns_ok_when_the_image_exists()
    {
        var service = new Mock<ISiteContentService>();
        service.Setup(s => s.DeleteGalleryImageAsync(1)).ReturnsAsync(true);
        var controller = new SiteContentController(service.Object);

        var result = await controller.DeleteGalleryImage(1);

        Assert.IsType<OkResult>(result);
    }

    [Fact]
    public async Task DeleteGalleryImage_returns_not_found_when_the_image_is_missing()
    {
        var service = new Mock<ISiteContentService>();
        service.Setup(s => s.DeleteGalleryImageAsync(999)).ReturnsAsync(false);
        var controller = new SiteContentController(service.Object);

        var result = await controller.DeleteGalleryImage(999);

        Assert.IsType<NotFoundResult>(result);
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData("", true)]
    [InlineData("https://www.youtube.com/watch?v=abc123", true)]
    [InlineData("https://youtu.be/abc123", true)]
    [InlineData("https://vimeo.com/12345", true)]
    [InlineData("https://player.vimeo.com/video/12345", true)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("data:text/html,<script>alert(1)</script>", false)]
    [InlineData("http://www.youtube.com/watch?v=abc123", false)]
    [InlineData("https://example.com/video/1", false)]
    [InlineData("https://youtube.com.evil.example/watch?v=abc123", false)]
    [InlineData("https://user@youtube.com/watch?v=abc123", false)]
    [InlineData("https://youtube.com:8443/watch?v=abc123", false)]
    [InlineData("not-a-url", false)]
    public void VideoUrl_accepts_only_https_youtube_or_vimeo_links(string? url, bool expected)
    {
        var request = new UpdateSiteContentRequest { VideoUrl = url };
        var valid = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            request, new System.ComponentModel.DataAnnotations.ValidationContext(request),
            new List<System.ComponentModel.DataAnnotations.ValidationResult>(), true);
        Assert.Equal(expected, valid);
    }

    [Fact]
    public void VideoUrl_is_capped_at_300_characters()
    {
        var request = new UpdateSiteContentRequest { VideoUrl = "https://youtu.be/" + new string('a', 300) };
        var valid = System.ComponentModel.DataAnnotations.Validator.TryValidateObject(
            request, new System.ComponentModel.DataAnnotations.ValidationContext(request),
            new List<System.ComponentModel.DataAnnotations.ValidationResult>(), true);
        Assert.False(valid);
    }
}
