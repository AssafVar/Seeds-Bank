using System.ComponentModel.DataAnnotations;
using System.Text;

namespace SeedsBank.Server.DTOs;

// bcrypt only uses the first 72 bytes, so a longer password would be silently cut: refuse it instead.
// MaxLength counts characters, which is not the same as bytes for non-ASCII passwords.
[AttributeUsage(AttributeTargets.Property)]
public sealed class MaxUtf8BytesAttribute : ValidationAttribute
{
    public const int Bcrypt = 72;
    private readonly int _max;

    public MaxUtf8BytesAttribute(int max = Bcrypt) : base($"The field {{0}} must be at most {max} bytes long.") => _max = max;

    public override bool IsValid(object? value) =>
        value is not string s || Encoding.UTF8.GetByteCount(s) <= _max;
}

// Display names are plain text: no tabs, newlines or other control characters.
[AttributeUsage(AttributeTargets.Property)]
public sealed class NoControlCharactersAttribute : ValidationAttribute
{
    public NoControlCharactersAttribute() : base("The field {0} must not contain control characters.") { }

    public override bool IsValid(object? value) =>
        value is not string s || !s.Any(char.IsControl);
}

public static class UserNameRules
{
    public const int MaxLength = 80;

    // Trimmed; blank means no name.
    public static string? Normalize(string? name)
    {
        var trimmed = name?.Trim();
        return string.IsNullOrEmpty(trimmed) ? null : trimmed;
    }
}

// The landing page embeds this link in an <iframe>, so only https YouTube or Vimeo links
// are stored: a javascript: or data: URL there would be stored XSS for every visitor.
// Blank is allowed (it clears the video). The client applies the same allowlist.
[AttributeUsage(AttributeTargets.Property)]
public sealed class VideoEmbedUrlAttribute : ValidationAttribute
{
    private static readonly HashSet<string> AllowedHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "youtube.com", "www.youtube.com", "youtu.be", "vimeo.com", "www.vimeo.com", "player.vimeo.com",
    };

    public VideoEmbedUrlAttribute() : base("The field {0} must be an https YouTube or Vimeo link.") { }

    public override bool IsValid(object? value) =>
        value is not string s
        || string.IsNullOrWhiteSpace(s)
        || (Uri.TryCreate(s.Trim(), UriKind.Absolute, out var uri)
            && uri.Scheme == Uri.UriSchemeHttps
            && uri.IsDefaultPort
            && string.IsNullOrEmpty(uri.UserInfo)
            && AllowedHosts.Contains(uri.Host));
}
