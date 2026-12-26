using SeedsBank.Server.Services.Ai;

namespace SeedsBank.Server.Tests.Ai;

public class AiTextTests
{
    [Theory]
    [InlineData(null, "")]
    [InlineData("", "")]
    [InlineData("  hello   world  ", "hello world")]
    [InlineData("a\nb\tc\r\nd", "a b c d")]
    [InlineData("zero\u200Bwidth", "zerowidth")]
    [InlineData("bidi\u202Eover\u2066ride", "bidioverride")]
    [InlineData("nul\u0000x", "nulx")]
    [InlineData("sep\u2028a\u2029b", "sep a b")]
    [InlineData("private\uE000use", "privateuse")]
    [InlineData("lone\uD800surrogate", "lonesurrogate")]
    [InlineData("var\uFE0Fiation", "variation")]
    [InlineData("sel\uFE00ec\uDB40\uDD00t", "select")]    // U+E0100 as a surrogate pair
    [InlineData("tag\uDB40\uDC41x", "tagx")]               // a tag character (U+E0041)
    [InlineData("סגול כהה", "סגול כהה")]
    [InlineData("emoji 🍅 ok", "emoji 🍅 ok")]
    public void Sanitize_cleans_text(string? input, string expected)
    {
        Assert.Equal(expected, AiText.Sanitize(input, 300));
    }

    [Fact]
    public void Sanitize_cuts_at_the_limit_and_never_in_the_middle_of_a_surrogate_pair()
    {
        Assert.Equal("abc", AiText.Sanitize("abcdef", 3));
        var cut = AiText.Sanitize(string.Concat(Enumerable.Repeat("🍅", 10)), 3);
        Assert.Equal("🍅🍅🍅", cut);
        Assert.False(char.IsHighSurrogate(cut[^1]));
        // The cut text never ends with a space either.
        Assert.Equal("ab", AiText.Sanitize("ab cd", 3));
    }

    [Fact]
    public void Key_straightens_apostrophes_and_ignores_case()
    {
        Assert.Equal("can't tell", AiText.Key(" Can\u2019t  TELL "));
    }
}
