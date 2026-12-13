using Microsoft.Extensions.Options;
using SeedsBank.Server.Services.Photos;
using SeedsBank.Server.Services.Pedigree;
using SkiaSharp;

namespace SeedsBank.Server.Tests.Photos;

// The photo pipeline: what goes in, what comes out, and what is refused before it is decoded.
public class PlantImageProcessorTests
{
    private static SkiaPlantImageProcessor Make(PhotoOptions? options = null) => new(Options.Create(options ?? new PhotoOptions()));

    private static async Task<ProcessedImage> Run(byte[] bytes, SkiaPlantImageProcessor? processor = null)
    {
        processor ??= Make();
        return await processor.ProcessAsync(new MemoryStream(bytes));
    }

    private static async Task<PedigreeException> Refused(byte[] bytes, SkiaPlantImageProcessor? processor = null) =>
        await Assert.ThrowsAsync<PedigreeException>(() => Run(bytes, processor));

    private static bool IsJpeg(byte[] bytes) => bytes.Length > 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF;

    [Theory]
    [InlineData("jpeg")]
    [InlineData("png")]
    [InlineData("webp")]
    public async Task Jpeg_png_and_webp_come_out_as_jpeg_with_a_thumbnail(string kind)
    {
        var input = kind switch { "jpeg" => PhotoFixtures.Jpeg(), "png" => PhotoFixtures.Png(), _ => PhotoFixtures.WebP() };

        var result = await Run(input);

        Assert.True(IsJpeg(result.Display));
        Assert.True(IsJpeg(result.Thumb));
        Assert.Equal((64, 32), (result.Width, result.Height));
    }

    [Fact]
    public async Task A_transparent_png_is_flattened_onto_white()
    {
        var result = await Run(PhotoFixtures.Png(transparent: true));

        using var bitmap = PhotoFixtures.Decode(result.Display);
        var pixel = bitmap.GetPixel(10, 10);
        Assert.True(pixel.Red > 240 && pixel.Green > 240 && pixel.Blue > 240, $"expected white, got {pixel}");
    }

    [Fact]
    public async Task A_big_picture_is_shrunk_to_a_long_edge_of_1600_and_a_thumbnail_of_320()
    {
        using var big = PhotoFixtures.Solid(3000, 2000, SKColors.Green);
        var result = await Run(PhotoFixtures.Encode(big, SKEncodedImageFormat.Jpeg));

        Assert.Equal((1600, 1067), (result.Width, result.Height));
        using var thumb = PhotoFixtures.Decode(result.Thumb);
        Assert.Equal((320, 213), (thumb.Width, thumb.Height));
    }

    [Fact]
    public async Task A_small_picture_is_never_enlarged()
    {
        var result = await Run(PhotoFixtures.Jpeg(100, 50));

        Assert.Equal((100, 50), (result.Width, result.Height));
        using var thumb = PhotoFixtures.Decode(result.Thumb);
        Assert.Equal((100, 50), (thumb.Width, thumb.Height));
    }

    [Fact]
    public async Task A_tall_picture_is_limited_by_its_height()
    {
        using var tall = PhotoFixtures.Solid(1000, 3200, SKColors.Green);
        var result = await Run(PhotoFixtures.Encode(tall, SKEncodedImageFormat.Png));

        Assert.Equal((500, 1600), (result.Width, result.Height));
    }

    // ---- metadata ----

    [Fact]
    public async Task The_fixture_really_carries_the_metadata_the_next_tests_look_for()
    {
        var input = PhotoFixtures.JpegWithMetadata();

        Assert.True(PhotoFixtures.Contains(input, "Exif"));
        Assert.True(PhotoFixtures.Contains(input, "ns.adobe.com/xap"));
        Assert.True(PhotoFixtures.Contains(input, PhotoFixtures.Secret));
        Assert.Contains((byte)0xE1, PhotoFixtures.Markers(input));
        Assert.Contains((byte)0xFE, PhotoFixtures.Markers(input));
        using var codec = SKCodec.Create(new MemoryStream(input));
        Assert.NotNull(codec); // a phone-style file the decoder accepts
        await Task.CompletedTask;
    }

    [Fact]
    public async Task Exif_gps_xmp_comment_and_appended_data_do_not_survive_a_jpeg()
    {
        var result = await Run(PhotoFixtures.JpegWithMetadata());

        foreach (var output in new[] { result.Display, result.Thumb })
        {
            Assert.False(PhotoFixtures.Contains(output, PhotoFixtures.Secret));
            Assert.False(PhotoFixtures.Contains(output, "Exif"));
            Assert.False(PhotoFixtures.Contains(output, "xap"));
            Assert.False(PhotoFixtures.Contains(output, "ICC_PROFILE"));
            Assert.False(PhotoFixtures.Contains(output, "PK"));
            // Only the JFIF header may sit before the picture data: no APP1..APP15, no comment.
            Assert.DoesNotContain(PhotoFixtures.Markers(output), m => (m >= 0xE1 && m <= 0xEF) || m == 0xFE);
        }
    }

    [Fact]
    public async Task Png_text_and_exif_chunks_do_not_survive()
    {
        var input = PhotoFixtures.PngWithMetadata();
        Assert.True(PhotoFixtures.Contains(input, PhotoFixtures.Secret));

        var result = await Run(input);

        Assert.False(PhotoFixtures.Contains(result.Display, PhotoFixtures.Secret));
        Assert.False(PhotoFixtures.Contains(result.Thumb, PhotoFixtures.Secret));
        Assert.DoesNotContain(PhotoFixtures.Markers(result.Display), m => (m >= 0xE1 && m <= 0xEF) || m == 0xFE);
    }

    [Fact]
    public async Task Trailing_data_after_a_webp_does_not_survive()
    {
        var input = PhotoFixtures.WebP().Concat(System.Text.Encoding.ASCII.GetBytes(PhotoFixtures.Secret)).ToArray();

        var result = await Run(input);

        Assert.False(PhotoFixtures.Contains(result.Display, PhotoFixtures.Secret));
    }

    [Fact]
    public async Task Orientation_6_gives_an_upright_picture()
    {
        // 64 x 32, left half red and right half blue, flagged "rotate 90 degrees clockwise": upright it is
        // 32 x 64 with the red on top and the blue below.
        var result = await Run(PhotoFixtures.JpegWithMetadata(64, 32, orientation: 6));

        Assert.Equal((32, 64), (result.Width, result.Height));
        using var bitmap = PhotoFixtures.Decode(result.Display);
        var top = bitmap.GetPixel(16, 8);
        var bottom = bitmap.GetPixel(16, 56);
        Assert.True(top.Red > 200 && top.Blue < 60, $"top should be red, got {top}");
        Assert.True(bottom.Blue > 200 && bottom.Red < 60, $"bottom should be blue, got {bottom}");
    }

    [Theory]
    [InlineData(1, true, 64, 32)]
    [InlineData(2, false, 64, 32)] // mirrored: the red half ends up on the right
    [InlineData(3, false, 64, 32)] // rotated half a turn
    [InlineData(5, true, 32, 64)]  // transposed: red on top
    [InlineData(8, false, 32, 64)] // rotated the other way: red at the bottom
    public async Task Every_orientation_lands_the_red_half_where_it_belongs(int orientation, bool redFirst, int width, int height)
    {
        var result = await Run(PhotoFixtures.JpegWithMetadata(64, 32, orientation));

        Assert.Equal((width, height), (result.Width, result.Height));
        using var bitmap = PhotoFixtures.Decode(result.Display);
        var first = width > height ? bitmap.GetPixel(8, 16) : bitmap.GetPixel(16, 8);
        Assert.Equal(redFirst, first.Red > first.Blue);
    }

    // ---- refusals ----

    [Theory]
    [InlineData("gif")]
    [InlineData("heic")]
    [InlineData("svg")]
    [InlineData("empty")]
    [InlineData("zeros")]
    public async Task Gif_heic_svg_and_junk_are_refused_by_their_bytes(string kind)
    {
        var bytes = kind switch
        {
            "gif" => PhotoFixtures.Gif(),
            "heic" => PhotoFixtures.Heic(),
            "svg" => PhotoFixtures.Text(),
            "empty" => Array.Empty<byte>(),
            _ => new byte[200],
        };

        var ex = await Refused(bytes);

        Assert.Equal(PedigreeCodes.InvalidImage, ex.Code);
        Assert.Equal(400, ex.StatusCode);
    }

    [Fact]
    public async Task A_cut_off_jpeg_is_refused()
    {
        var jpeg = PhotoFixtures.Jpeg(400, 300);

        var ex = await Refused(jpeg[..(jpeg.Length / 2)]);

        Assert.Equal(PedigreeCodes.InvalidImage, ex.Code);
    }

    [Fact]
    public async Task A_jpeg_header_followed_by_garbage_is_refused_without_library_text()
    {
        var ex = await Refused(new byte[] { 0xFF, 0xD8, 0xFF, 0xE0 }.Concat(new byte[100]).ToArray());

        Assert.Equal(PedigreeCodes.InvalidImage, ex.Code);
        Assert.Equal("Use a JPEG, PNG or WebP picture.", ex.Message);
    }

    [Fact]
    public async Task An_animated_webp_is_refused()
    {
        var animated = PhotoFixtures.AnimatedWebP();
        using (var codec = SKCodec.Create(new MemoryStream(animated)))
        {
            Assert.NotNull(codec);
            Assert.Equal(2, codec.FrameCount); // it really is an animation, so that is why it is refused
        }

        var ex = await Refused(animated);

        Assert.Equal(PedigreeCodes.InvalidImage, ex.Code);
    }

    [Fact]
    public async Task A_picture_over_the_pixel_cap_is_refused_from_its_header_alone_and_fast()
    {
        // 5000 x 5000 = 25 MP, over the 24 MP cap. The file has no pixel data worth decoding.
        var started = DateTime.UtcNow;
        var ex = await Refused(PhotoFixtures.PngHeaderOnly(5000, 5000));

        Assert.Equal(PedigreeCodes.ImageTooLarge, ex.Code);
        Assert.Equal(400, ex.StatusCode);
        Assert.True(DateTime.UtcNow - started < TimeSpan.FromSeconds(2));
    }

    [Fact]
    public async Task A_picture_with_a_huge_side_is_refused_even_when_it_is_thin()
    {
        var ex = await Refused(PhotoFixtures.PngHeaderOnly(30_000, 10));

        Assert.Equal(PedigreeCodes.ImageTooLarge, ex.Code);
    }

    [Fact]
    public async Task A_picture_just_under_the_pixel_cap_is_accepted_by_the_header_check()
    {
        // 4000 x 6000 = 24 MP exactly: allowed by the cap (its fake pixel data then fails to decode: invalid_image, not too large).
        var ex = await Refused(PhotoFixtures.PngHeaderOnly(4000, 6000));

        Assert.Equal(PedigreeCodes.InvalidImage, ex.Code);
    }

    [Fact]
    public async Task The_pixel_cap_comes_from_the_options()
    {
        var processor = Make(new PhotoOptions { MaxPixels = 1000 });

        var ex = await Refused(PhotoFixtures.Jpeg(64, 32), processor);

        Assert.Equal(PedigreeCodes.ImageTooLarge, ex.Code);
    }

    [Fact]
    public async Task A_stream_over_the_size_cap_is_refused_however_many_bytes_it_claims()
    {
        var processor = Make(new PhotoOptions { MaxFileBytes = 1000 });

        var ex = await Refused(PhotoFixtures.Jpeg(300, 300), processor);

        Assert.Equal(PedigreeCodes.FileTooLarge, ex.Code);
    }

    // ---- limits ----

    [Fact]
    public async Task When_every_slot_is_taken_a_job_waits_then_answers_503_image_busy()
    {
        var processor = Make(new PhotoOptions { MaxConcurrentJobs = 1, TimeoutSeconds = 1 });
        await processor.Slots.WaitAsync();
        try
        {
            var ex = await Refused(PhotoFixtures.Jpeg(), processor);

            Assert.Equal(PedigreeCodes.ImageBusy, ex.Code);
            Assert.Equal(503, ex.StatusCode);
            Assert.Equal(5, ex.RetryAfterSeconds);
        }
        finally
        {
            processor.Slots.Release();
        }
    }

    [Fact]
    public async Task At_most_the_configured_number_of_jobs_run_at_once()
    {
        var processor = Make(new PhotoOptions { MaxConcurrentJobs = 2, TimeoutSeconds = 20 });
        var running = 0;
        var peak = 0;
        processor.TestHook = _ =>
        {
            var now = Interlocked.Increment(ref running);
            int seen;
            while ((seen = Volatile.Read(ref peak)) < now && Interlocked.CompareExchange(ref peak, now, seen) != seen) { }
            Thread.Sleep(150);
            Interlocked.Decrement(ref running);
            return new ProcessedImage(new byte[] { 1 }, new byte[] { 1 }, 1, 1);
        };

        var jpeg = PhotoFixtures.Jpeg();
        await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => processor.ProcessAsync(new MemoryStream(jpeg))));

        Assert.Equal(2, peak);
        Assert.Equal(2, processor.Slots.CurrentCount);
    }

    [Fact]
    public async Task A_job_that_outlives_its_deadline_is_refused_and_keeps_its_slot_until_it_ends()
    {
        var processor = Make(new PhotoOptions { MaxConcurrentJobs = 1, TimeoutSeconds = 1 });
        var release = new ManualResetEventSlim();
        processor.TestHook = _ =>
        {
            release.Wait(TimeSpan.FromSeconds(10));
            return new ProcessedImage(new byte[] { 1 }, new byte[] { 1 }, 1, 1);
        };

        var started = DateTime.UtcNow;
        var ex = await Refused(PhotoFixtures.Jpeg(), processor);

        Assert.Equal(PedigreeCodes.InvalidImage, ex.Code);
        Assert.True(DateTime.UtcNow - started < TimeSpan.FromSeconds(5));
        Assert.Equal(0, processor.Slots.CurrentCount); // still running: the slot is not free
        release.Set();
        await WaitUntil(() => processor.Slots.CurrentCount == 1);
    }

    private static async Task WaitUntil(Func<bool> condition)
    {
        for (var i = 0; i < 100 && !condition(); i++) await Task.Delay(50);
        Assert.True(condition());
    }
}
