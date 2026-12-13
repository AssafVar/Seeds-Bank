using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using SkiaSharp;

namespace SeedsBank.Server.Tests.Photos;

// Pictures built in memory for the photo tests: real encoded files, with the
// phone-style metadata a real camera adds spliced in by hand.
public static class PhotoFixtures
{
    // Text that must never survive the re-encode.
    public const string Secret = "SECRETGPSMARKER";

    public static SKBitmap Solid(int width, int height, SKColor color, bool leftHalfOnly = false)
    {
        var bitmap = new SKBitmap(width, height);
        using var canvas = new SKCanvas(bitmap);
        canvas.Clear(SKColors.Blue);
        using var paint = new SKPaint { Color = color };
        canvas.DrawRect(0, 0, leftHalfOnly ? width / 2f : width, height, paint);
        return bitmap;
    }

    public static byte[] Encode(SKBitmap bitmap, SKEncodedImageFormat format, int quality = 90)
    {
        using var image = SKImage.FromBitmap(bitmap);
        using var data = image.Encode(format, quality);
        return data.ToArray();
    }

    // Left half red, right half blue.
    public static byte[] Jpeg(int width = 64, int height = 32)
    {
        using var bitmap = Solid(width, height, SKColors.Red, leftHalfOnly: true);
        return Encode(bitmap, SKEncodedImageFormat.Jpeg);
    }

    public static byte[] Png(int width = 64, int height = 32, bool transparent = false)
    {
        using var bitmap = Solid(width, height, SKColors.Red, leftHalfOnly: true);
        if (transparent)
        {
            using var canvas = new SKCanvas(bitmap);
            canvas.Clear(SKColors.Transparent);
        }
        return Encode(bitmap, SKEncodedImageFormat.Png);
    }

    public static byte[] WebP(int width = 64, int height = 32)
    {
        using var bitmap = Solid(width, height, SKColors.Red, leftHalfOnly: true);
        return Encode(bitmap, SKEncodedImageFormat.Webp, 80);
    }

    // ---- JPEG with a phone's metadata ----

    // EXIF (orientation, a description holding the secret, GPS latitude/longitude), XMP, a comment, and
    // a trailing blob, all carrying the secret.
    public static byte[] JpegWithMetadata(int width = 64, int height = 32, int orientation = 1)
    {
        var jpeg = Jpeg(width, height);
        var withoutSoi = jpeg.AsSpan(2).ToArray();

        var xmp = Encoding.ASCII.GetBytes("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>" + Secret + "</x:xmpmeta>");
        var com = Encoding.ASCII.GetBytes(Secret + " comment");
        var output = new MemoryStream();
        output.Write(new byte[] { 0xFF, 0xD8 });
        Segment(output, 0xE1, ExifPayload(orientation));
        Segment(output, 0xE1, xmp);
        Segment(output, 0xFE, com);
        output.Write(withoutSoi);
        output.Write(Encoding.ASCII.GetBytes("PK\u0003\u0004" + Secret)); // appended after EOI
        return output.ToArray();
    }

    private static void Segment(Stream stream, byte marker, byte[] payload)
    {
        stream.WriteByte(0xFF);
        stream.WriteByte(marker);
        var length = new byte[2];
        BinaryPrimitives.WriteUInt16BigEndian(length, (ushort)(payload.Length + 2));
        stream.Write(length);
        stream.Write(payload);
    }

    // A little-endian TIFF: IFD0 { ImageDescription, Orientation, GPSInfo pointer } and a GPS IFD.
    private static byte[] ExifPayload(int orientation)
    {
        var description = Encoding.ASCII.GetBytes(Secret + "\0");
        var tiff = new MemoryStream();
        var w = new BinaryWriter(tiff);
        w.Write(new byte[] { (byte)'I', (byte)'I', 42, 0 });
        w.Write(8u);                       // IFD0 at 8
        // IFD0: 3 entries (2 + 3*12 + 4 = 42 bytes) -> next data at 8 + 42 = 50
        w.Write((ushort)3);
        Entry(w, 0x010E, 2, (uint)description.Length, 50u);                 // ImageDescription -> data at 50
        Entry(w, 0x0112, 3, 1, (uint)orientation);                          // Orientation (short, inline)
        var gpsOffset = 50u + (uint)description.Length;
        Entry(w, 0x8825, 4, 1, gpsOffset);                                  // GPSInfo -> GPS IFD
        w.Write(0u);                       // no next IFD
        w.Write(description);
        // GPS IFD: 4 entries
        w.Write((ushort)4);
        var data = gpsOffset + 2 + 4 * 12 + 4;
        Entry(w, 0x0001, 2, 2, (uint)'N');                                  // GPSLatitudeRef "N"
        Entry(w, 0x0002, 5, 3, data);                                       // GPSLatitude (3 rationals)
        Entry(w, 0x0003, 2, 2, (uint)'E');                                  // GPSLongitudeRef
        Entry(w, 0x0004, 5, 3, data + 24);                                  // GPSLongitude
        w.Write(0u);
        foreach (var (num, den) in new[] { (32u, 1u), (4u, 1u), (1234u, 100u), (35u, 1u), (12u, 1u), (5678u, 100u) })
        {
            w.Write(num);
            w.Write(den);
        }
        var payload = new List<byte>(Encoding.ASCII.GetBytes("Exif\0\0"));
        payload.AddRange(tiff.ToArray());
        return payload.ToArray();
    }

    private static void Entry(BinaryWriter w, ushort tag, ushort type, uint count, uint value)
    {
        w.Write(tag);
        w.Write(type);
        w.Write(count);
        w.Write(value);
    }

    // ---- PNG with text metadata ----

    public static byte[] PngWithMetadata()
    {
        var png = Png();
        var output = new MemoryStream();
        output.Write(png, 0, 8 + 25); // signature + IHDR (4 + 4 + 13 + 4 = 25)
        PngChunk(output, "tEXt", Encoding.ASCII.GetBytes("Comment\0" + Secret));
        PngChunk(output, "eXIf", Encoding.ASCII.GetBytes("MM\0*" + Secret));
        output.Write(png, 8 + 25, png.Length - 8 - 25);
        return output.ToArray();
    }

    public static void PngChunk(Stream stream, string type, byte[] data)
    {
        var length = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(length, (uint)data.Length);
        stream.Write(length);
        var body = Encoding.ASCII.GetBytes(type).Concat(data).ToArray();
        stream.Write(body);
        var crc = new byte[4];
        BinaryPrimitives.WriteUInt32BigEndian(crc, Crc32(body));
        stream.Write(crc);
    }

    // A PNG whose header claims a huge picture; the pixel data is not there. Only the header may be read.
    public static byte[] PngHeaderOnly(int width, int height)
    {
        var output = new MemoryStream();
        output.Write(new byte[] { 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A });
        var ihdr = new byte[13];
        BinaryPrimitives.WriteUInt32BigEndian(ihdr.AsSpan(0), (uint)width);
        BinaryPrimitives.WriteUInt32BigEndian(ihdr.AsSpan(4), (uint)height);
        ihdr[8] = 1; // bit depth
        ihdr[9] = 0; // greyscale
        PngChunk(output, "IHDR", ihdr);
        using var z = new MemoryStream();
        using (var deflate = new ZLibStream(z, CompressionLevel.Fastest, leaveOpen: true)) deflate.Write(new byte[16]);
        PngChunk(output, "IDAT", z.ToArray());
        PngChunk(output, "IEND", Array.Empty<byte>());
        return output.ToArray();
    }

    private static uint Crc32(byte[] data)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var b in data)
        {
            crc ^= b;
            for (var i = 0; i < 8; i++) crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
        }
        return ~crc;
    }

    // ---- other things that are not allowed ----

    public static byte[] Gif() => Encoding.ASCII.GetBytes("GIF89a").Concat(new byte[32]).ToArray();

    public static byte[] Heic() =>
        new byte[] { 0, 0, 0, 0x18 }.Concat(Encoding.ASCII.GetBytes("ftypheic")).Concat(new byte[32]).ToArray();

    public static byte[] Text() => Encoding.UTF8.GetBytes("<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>");

    // An animated WebP of two frames, assembled from two single-frame files.
    public static byte[] AnimatedWebP()
    {
        var frames = new[] { WebP(16, 16), WebP(16, 16) }.Select(FrameChunk).ToArray();
        var body = new MemoryStream();
        body.Write(Encoding.ASCII.GetBytes("WEBP"));
        var vp8x = new byte[10];
        vp8x[0] = 0x02; // animation flag
        Put24(vp8x, 4, 15);
        Put24(vp8x, 7, 15);
        Chunk(body, "VP8X", vp8x);
        Chunk(body, "ANIM", new byte[6]);
        foreach (var frame in frames)
        {
            var anmf = new byte[16 + frame.Length];
            Put24(anmf, 6, 15);   // width - 1
            Put24(anmf, 9, 15);   // height - 1
            Put24(anmf, 12, 100); // duration
            frame.CopyTo(anmf, 16);
            Chunk(body, "ANMF", anmf);
        }
        var file = new MemoryStream();
        file.Write(Encoding.ASCII.GetBytes("RIFF"));
        file.Write(BitConverter.GetBytes((uint)body.Length));
        file.Write(body.ToArray());
        return file.ToArray();
    }

    // The "VP8 "/"VP8L" chunk (header and padding included) of a simple WebP.
    private static byte[] FrameChunk(byte[] webp) => webp.AsSpan(12).ToArray();

    private static void Chunk(Stream stream, string type, byte[] data)
    {
        stream.Write(Encoding.ASCII.GetBytes(type));
        stream.Write(BitConverter.GetBytes((uint)data.Length));
        stream.Write(data);
        if (data.Length % 2 == 1) stream.WriteByte(0);
    }

    private static void Put24(byte[] buffer, int offset, int value)
    {
        buffer[offset] = (byte)value;
        buffer[offset + 1] = (byte)(value >> 8);
        buffer[offset + 2] = (byte)(value >> 16);
    }

    // ---- looking at an output JPEG ----

    // The markers of a JPEG up to its scan (SOS), in order.
    public static List<byte> Markers(byte[] jpeg)
    {
        var markers = new List<byte>();
        var i = 2;
        while (i + 4 <= jpeg.Length)
        {
            if (jpeg[i] != 0xFF) break;
            var marker = jpeg[i + 1];
            markers.Add(marker);
            if (marker == 0xDA) break;
            i += 2 + BinaryPrimitives.ReadUInt16BigEndian(jpeg.AsSpan(i + 2));
        }
        return markers;
    }

    public static bool Contains(byte[] data, string text) =>
        data.AsSpan().IndexOf(Encoding.ASCII.GetBytes(text)) >= 0;

    public static SKBitmap Decode(byte[] bytes) => SKBitmap.Decode(bytes);
}
