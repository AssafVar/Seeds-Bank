using System.ComponentModel.DataAnnotations;
using Microsoft.Extensions.Options;
using SeedsBank.Server.Services.Pedigree;
using SeedsBank.Server.Storage;
using SkiaSharp;

namespace SeedsBank.Server.Services.Photos;

// Limits of the photo pipeline, section "Photos". The defaults are the
// reviewed ones; they exist as options so a small host can lower them.
// Validated at startup (like the rate limits): a bad value stops the app instead of
// quietly removing a safety limit. The upper bounds are the hard limits of the design.
public class PhotoOptions
{
    public const string SectionName = "Photos";

    // The release switch: while false, POST (upload) answers 503 uploads_disabled. List, edit and delete stay on.
    // On by default; ops can turn uploads off (Photos__UploadsEnabled=false) without a deploy of code.
    public bool UploadsEnabled { get; set; } = true;

    // At most this many of one user's pictures are decoded at once; another upload gets 429 + Retry-After.
    [Range(1, 4)]
    public int MaxDecodesPerUser { get; set; } = 1;

    // The upload as sent. Past it: 400 file_too_large. Cannot go above 8 MB: the request body cap (8.65 MB) is built on it.
    [Range(1_024, 8 * 1024 * 1024)]
    public int MaxFileBytes { get; set; } = 8 * 1024 * 1024;

    // Decoded size. Read from the header BEFORE decoding; past either: 400 image_too_large.
    [Range(1_000, 24_000_000)]
    public int MaxPixels { get; set; } = 24_000_000;

    [Range(100, 12_000)]
    public int MaxSide { get; set; } = 12_000;

    [Range(100, 4_000)]
    public int DisplayLongEdge { get; set; } = 1_600;

    [Range(10, 95)]
    public int DisplayQuality { get; set; } = 82;

    [Range(50, 1_000)]
    public int ThumbLongEdge { get; set; } = 320;

    [Range(10, 95)]
    public int ThumbQuality { get; set; } = 75;

    // At most this many images are decoded at once; a job waits at most
    // TimeoutSeconds for a slot (503 image_busy) and runs at most that long (400 invalid_image).
    [Range(1, 8)]
    public int MaxConcurrentJobs { get; set; } = 2;

    [Range(1, 120)]
    public int TimeoutSeconds { get; set; } = 20;
}

public sealed record ProcessedImage(byte[] Display, byte[] Thumb, int Width, int Height);

public interface IPlantImageProcessor
{
    /// <summary>
    /// Turns an uploaded picture into a new display JPEG and a thumbnail JPEG. The uploaded bytes are never kept,
    /// and nothing of them survives except the pixels: no EXIF, GPS, XMP, ICC profile or embedded thumbnail.
    /// Throws PedigreeException (invalid_image, image_too_large, file_too_large, image_busy).
    /// </summary>
    Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default);

    /// <summary>
    /// For the AI worker: shrinks a STORED picture to at most longEdge pixels on its long edge and re-encodes it as a
    /// JPEG, in memory. Same gates as an upload (size cap, magic bytes, header limits, decode slot and deadline), so
    /// nothing of the original container survives and the AI cannot starve uploads. Throws PedigreeException
    /// (invalid_image, image_too_large, file_too_large, image_busy).
    /// </summary>
    Task<byte[]> ResizeForAiAsync(Stream stored, int longEdge, int quality, CancellationToken ct = default) =>
        throw new NotSupportedException();
}

// The Skia implementation. The order is the security control: size, then magic
// bytes, then the header (dimensions and frame count) and only then a decode.
public sealed class SkiaPlantImageProcessor : IPlantImageProcessor, IDisposable
{
    private readonly PhotoOptions _options;
    private readonly SemaphoreSlim _slots;

    public SkiaPlantImageProcessor(IOptions<PhotoOptions> options)
    {
        _options = options.Value;
        _slots = new SemaphoreSlim(Math.Max(1, _options.MaxConcurrentJobs));
    }

    // Tests only: replaces the decode, to hold a slot or to outlive the deadline.
    internal Func<byte[], ProcessedImage>? TestHook { get; set; }

    internal SemaphoreSlim Slots => _slots;

    // A stored picture is a 1600 px re-encode of a few hundred KB; one larger than this is skipped, not sent.
    internal const int MaxStoredBytesForAi = 5 * 1024 * 1024;

    public Task<ProcessedImage> ProcessAsync(Stream upload, CancellationToken ct = default) =>
        RunAsync(upload, _options.MaxFileBytes, bytes => TestHook is null ? Encode(bytes) : TestHook(bytes), ct);

    public Task<byte[]> ResizeForAiAsync(Stream stored, int longEdge, int quality, CancellationToken ct = default) =>
        RunAsync(stored, Math.Min(_options.MaxFileBytes, MaxStoredBytesForAi), bytes => ResizeForAi(bytes, longEdge, quality), ct);

    private async Task<T> RunAsync<T>(Stream upload, int maxBytes, Func<byte[], T> work, CancellationToken ct)
    {
        // 1. The bytes, never more than the cap (a lying length cannot make us buffer more).
        var buffer = new MemoryStream();
        var chunk = new byte[81_920];
        int read;
        while ((read = await upload.ReadAsync(chunk, ct)) > 0)
        {
            if (buffer.Length + read > maxBytes) throw FileTooLarge();
            buffer.Write(chunk, 0, read);
        }
        var bytes = buffer.ToArray();
        if (bytes.Length == 0) throw Invalid();

        // 2. What it really is, by its bytes. File name and Content-Type were never looked at.
        if (ImageTypeValidator.DetectByContent(bytes) is null) throw Invalid();

        // 3. A slot, then the work off the request thread with a deadline. A job that outlives the
        // deadline keeps its slot until it ends, so the number of live decodes stays bounded.
        var timeout = TimeSpan.FromSeconds(Math.Max(1, _options.TimeoutSeconds));
        if (!await _slots.WaitAsync(timeout, ct)) throw Busy();

        Task<T> job;
        try
        {
            job = Task.Run(() =>
            {
                try { return work(bytes); }
                finally { _slots.Release(); }
            }, CancellationToken.None);
        }
        catch
        {
            _slots.Release();
            throw;
        }

        var finished = await Task.WhenAny(job, Task.Delay(timeout, ct));
        if (finished != job)
        {
            ct.ThrowIfCancellationRequested();
            _ = job.ContinueWith(t => _ = t.Exception, TaskContinuationOptions.OnlyOnFaulted);
            throw Invalid();
        }
        return await job;
    }

    private byte[] ResizeForAi(byte[] bytes, int longEdge, int quality)
    {
        try
        {
            using var source = Decode(bytes, out var origin);
            var swap = origin >= SKEncodedOrigin.LeftTop;
            using var small = Render(source, origin, swap ? source.Height : source.Width, swap ? source.Width : source.Height, longEdge);
            return JpegBytes(small, quality);
        }
        catch (PedigreeException)
        {
            throw;
        }
        catch (Exception)
        {
            throw Invalid();
        }
    }

    // The header first (size and frame count, before a single pixel is decoded), then the whole picture. A picture
    // that does not decode completely (a cut-off upload, a corrupt file) is refused, not shown half grey.
    private SKBitmap Decode(byte[] bytes, out SKEncodedOrigin origin)
    {
        using var data = SKData.CreateCopy(bytes);
        using var codec = SKCodec.Create(data);
        if (codec is null) throw Invalid();

        var info = codec.Info;
        if (info.Width <= 0 || info.Height <= 0) throw Invalid();
        if (info.Width > _options.MaxSide || info.Height > _options.MaxSide
            || (long)info.Width * info.Height > _options.MaxPixels)
        {
            throw new PedigreeException(null, PedigreeCodes.ImageTooLarge,
                $"That picture is too big. Use one of up to {_options.MaxPixels / 1_000_000} megapixels.");
        }
        if (codec.FrameCount > 1) throw Invalid();

        origin = codec.EncodedOrigin;
        var pixelInfo = new SKImageInfo(info.Width, info.Height, SKColorType.Rgba8888, SKAlphaType.Premul);
        var source = new SKBitmap(pixelInfo);
        if (codec.GetPixels(pixelInfo, source.GetPixels()) != SKCodecResult.Success)
        {
            source.Dispose();
            throw Invalid();
        }
        return source;
    }

    private ProcessedImage Encode(byte[] bytes)
    {
        try
        {
            using var source = Decode(bytes, out var origin);

            var swap = origin >= SKEncodedOrigin.LeftTop;
            var orientedWidth = swap ? source.Height : source.Width;
            var orientedHeight = swap ? source.Width : source.Height;

            using var display = Render(source, origin, orientedWidth, orientedHeight, _options.DisplayLongEdge);
            using var thumb = Render(display, SKEncodedOrigin.TopLeft, display.Width, display.Height, _options.ThumbLongEdge);
            return new ProcessedImage(
                JpegBytes(display, _options.DisplayQuality), JpegBytes(thumb, _options.ThumbQuality), display.Width, display.Height);
        }
        catch (PedigreeException)
        {
            throw;
        }
        catch (Exception)
        {
            // Library text (paths, native messages) never leaves the server.
            throw Invalid();
        }
    }

    // Draws the picture upright (EXIF orientation applied), scaled so the long edge is at most `longEdge`
    // (never enlarged), onto a fresh white surface: a transparent PNG becomes opaque, and the new
    // surface has no colour profile, so nothing of the original container is carried over.
    private static SKBitmap Render(SKBitmap source, SKEncodedOrigin origin, int orientedWidth, int orientedHeight, int longEdge)
    {
        var scale = Math.Min(1d, (double)longEdge / Math.Max(orientedWidth, orientedHeight));
        var width = Math.Max(1, (int)Math.Round(orientedWidth * scale));
        var height = Math.Max(1, (int)Math.Round(orientedHeight * scale));

        var target = new SKBitmap(new SKImageInfo(width, height, SKColorType.Rgba8888, SKAlphaType.Premul));
        using var canvas = new SKCanvas(target);
        canvas.Clear(SKColors.White);
        canvas.Scale((float)width / orientedWidth, (float)height / orientedHeight);
        canvas.Concat(OrientationMatrix(origin, source.Width, source.Height));
        using var image = SKImage.FromBitmap(source);
        using var paint = new SKPaint { IsAntialias = true };
        canvas.DrawImage(image, 0, 0, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear), paint);
        return target;
    }

    // Maps source pixels to upright pixels for each of the eight EXIF orientations.
    internal static SKMatrix OrientationMatrix(SKEncodedOrigin origin, int w, int h) => origin switch
    {
        SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, w, 0, 1, 0, 0, 0, 1),
        SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, w, 0, -1, h, 0, 0, 1),
        SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, h, 0, 0, 1),
        SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),
        SKEncodedOrigin.RightTop => new SKMatrix(0, -1, h, 1, 0, 0, 0, 0, 1),
        SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, h, -1, 0, w, 0, 0, 1),
        SKEncodedOrigin.LeftBottom => new SKMatrix(0, 1, 0, -1, 0, w, 0, 0, 1),
        _ => SKMatrix.Identity,
    };

    private static byte[] JpegBytes(SKBitmap bitmap, int quality)
    {
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, quality);
        if (encoded is null) throw Invalid();
        return encoded.ToArray();
    }

    private static PedigreeException Invalid() =>
        new("file", PedigreeCodes.InvalidImage, "Use a JPEG, PNG or WebP picture.");

    private static PedigreeException FileTooLarge() =>
        new("file", PedigreeCodes.FileTooLarge, "That picture is too big. Use one under 8 MB.");

    private static PedigreeException Busy() =>
        new("file", PedigreeCodes.ImageBusy, "The server is busy with other pictures. Try again in a moment.", 503) { RetryAfterSeconds = 5 };

    public void Dispose() => _slots.Dispose();
}
