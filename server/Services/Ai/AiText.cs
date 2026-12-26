using System.Globalization;
using System.Text;

namespace SeedsBank.Server.Services.Ai;

// Plain-text cleaning for everything that goes to or comes from the model. Pure.
public static class AiText
{
    public const int MaxName = 60;
    public const int MaxLabel = 60;
    public const int MaxNote = 300;
    public const int MaxReason = 300;

    // Control, zero-width, bidi, line/paragraph separators, private use, unassigned and broken surrogates are
    // removed; every kind of whitespace (newlines, tabs) becomes one space; runs of spaces collapse; trimmed;
    // cut at max characters (never in the middle of a surrogate pair).
    public static string Sanitize(string? text, int max)
    {
        if (string.IsNullOrEmpty(text)) return "";

        var sb = new StringBuilder(Math.Min(text.Length, max + 8));
        var count = 0;
        var pendingSpace = false;
        foreach (var rune in text.EnumerateRunes())
        {
            if (Rune.IsWhiteSpace(rune))
            {
                pendingSpace = sb.Length > 0;
                continue;
            }
            if (rune.Value == 0xFFFD || IsBad(rune)) continue;

            if (pendingSpace)
            {
                if (count + 1 >= max) break;
                sb.Append(' ');
                count++;
                pendingSpace = false;
            }
            if (count + 1 > max) break;
            sb.Append(rune.ToString());
            count++;
        }
        return sb.ToString();
    }

    // Variation selectors (U+FE00-FE0F, U+E0100-E01EF) are marks that can hide data in plain-looking text.
    private static bool IsBad(Rune rune) =>
        rune.Value is >= 0xFE00 and <= 0xFE0F or >= 0xE0100 and <= 0xE01EF
        || Rune.GetUnicodeCategory(rune) is
        UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.LineSeparator
        or UnicodeCategory.ParagraphSeparator or UnicodeCategory.PrivateUse or UnicodeCategory.OtherNotAssigned
        or UnicodeCategory.Surrogate;

    // Matching key for labels: sanitized, lower case, curly apostrophes straightened.
    public static string Key(string? text) =>
        Sanitize(text, MaxLabel).Replace('\u2019', '\'').Replace('\u2018', '\'').ToLowerInvariant();
}
