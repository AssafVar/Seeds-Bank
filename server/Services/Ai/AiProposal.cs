using System.Text.Json;
using System.Text.RegularExpressions;

namespace SeedsBank.Server.Services.Ai;

// Step 9, S4: "propose traits for a population". Pure types and rules (no database, no provider).
//
// Stage 1 (one call per sampled plant, with photos) fills FIXED slots with short plain text. Stage 2 (one text-only
// call) reads those descriptions and drafts the traits that vary. Everything the model says is untrusted: the
// draft is cleaned, capped and checked here, and a human approves it before it becomes a real trait.

// The slots stage 1 describes. The slot a stage-2 trait is "based on" decides its kind (fruit, leaf, plant) on the
// server; the model never sets the kind or the "less reliable" flag.
public static class AiDescribeSlots
{
    public static readonly string[] Keys =
    [
        "fruit_colour", "fruit_shape", "fruit_surface", "fruit_size",
        "leaf_form", "leaf_damage", "plant_vigour", "plant_habit",
    ];

    // "Other" is what the model answers when a trait is not tied to one slot. Treated as the least reliable kind.
    public const string Other = "other";

    public const int MaxValueLength = 60;

    public static string KindOf(string? slot) => slot switch
    {
        not null when slot.StartsWith("fruit_", StringComparison.Ordinal) && Array.IndexOf(Keys, slot) >= 0 => AiProposalKinds.Fruit,
        not null when slot.StartsWith("leaf_", StringComparison.Ordinal) && Array.IndexOf(Keys, slot) >= 0 => AiProposalKinds.Leaf,
        _ => AiProposalKinds.Plant,
    };
}

public static class AiProposalKinds
{
    public const string Fruit = "fruit";
    public const string Leaf = "leaf";
    public const string Plant = "plant";

    // Leaf and whole-plant traits are the ones the AI judges less well (the bake-off): the SERVER marks them.
    public static bool LessReliable(string kind) => kind is Leaf or Plant;
}

// A trait draft. Key is "t1", "t2" ... in order (the client sends it back on approval). ExistingTraitId is set when
// the draft reuses an AI trait the project already has.
public sealed record AiProposedOption(string Label, string? Note, IReadOnlyList<string> ExamplePlantIds);

public sealed record AiProposedTrait(
    string Key, string Name, string Type, string Kind, string? HowToJudge, bool LessReliable,
    int? ExistingTraitId, IReadOnlyList<AiProposedOption> Options);

public sealed record AiProposal(IReadOnlyList<AiProposedTrait> Traits, int SampleSize);

// An AI trait of the project, shown to the proposing model so a new generation lands on the same traits.
public sealed record AiExistingTrait(int Id, string Name, string Type, string? HowToJudge, IReadOnlyList<(string Label, string? Note)> Options)
{
    public string Key => "e" + Id;
}

// One described plant: "S1".."Sn" is what the model sees, PlantId is what the server keeps.
public sealed record AiSamplePlant(string Index, string PlantId, IReadOnlyDictionary<string, string> Description);

public sealed record AiSynthesisResult(bool Parsed, AiProposal? Proposal, int Dropped)
{
    public static readonly AiSynthesisResult Unusable = new(false, null, 0);
}

public static class AiProposalRules
{
    public const int MaxTraits = 8;
    public const int MinOptions = 2;
    public const int MaxOptions = 6;
    public const int MaxExamples = 3;
    public const int MaxNoteLength = 160;
    public const int MaxHowToJudgeLength = 200;
    public const int MaxProposalBytes = 64 * 1024;
    public const int MaxExistingTraitsInPrompt = 12;

    // Disease and pest names are never proposed: a photo cannot tell them apart (4 of 30 right in the bake-off), so
    // only damage or severity levels are allowed. A safety net behind the prompt, matched on whole words.
    private static readonly Regex Denylist = new(
        @"\b(blight\w*|mosaic\w*|virus\w*|viral|mold\w*|mould\w*|mildew\w*|mites?|wilt\w*|canker\w*|rot(ten|ting|s)?|rust|scab\w*|fung\w*|"
        + @"bacteri\w*|diseas\w*|infect\w*|pathogen\w*|septoria|fusarium|verticillium|anthracnose|thrips|aphid\w*|whitefl\w*|"
        + @"botrytis|phytophthora|alternaria|damping[\s-]*off)\b",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromMilliseconds(200));

    // Words an option must never be, so it cannot be confused with the "no answer" values of scoring.
    private static readonly HashSet<string> ControlWords = new(StringComparer.Ordinal)
    {
        "can't tell", "cant tell", "cannot tell", "yes", "no", "unknown", "n/a", "na",
    };

    public static bool MentionsDisease(string text)
    {
        try { return Denylist.IsMatch(text.Normalize(System.Text.NormalizationForm.FormKC)); }
        catch (RegexMatchTimeoutException) { return true; }
    }

    // Web addresses and markup have no place in a trait name, option or note.
    public static bool HasUrlOrMarkup(string raw) => HasUrlOrMarkupNormalized(raw.Normalize(System.Text.NormalizationForm.FormKC));

    private static bool HasUrlOrMarkupNormalized(string text) =>
        text.Contains('<') || text.Contains('>') || text.Contains('`') || text.Contains("](", StringComparison.Ordinal)
        || text.Contains("http", StringComparison.OrdinalIgnoreCase) || text.Contains("://", StringComparison.Ordinal)
        || text.Contains("www.", StringComparison.OrdinalIgnoreCase) || text.Contains("javascript:", StringComparison.OrdinalIgnoreCase)
        || text.Contains("mailto:", StringComparison.OrdinalIgnoreCase) || text.Contains("data:", StringComparison.OrdinalIgnoreCase)
        || text.Contains("&#", StringComparison.Ordinal) || text.Contains("&lt", StringComparison.OrdinalIgnoreCase);

    // Sample aliases ("like S1 or S3", "(S4)", "S1, S2") mean nothing once the trait exists: removed from notes and hints,
    // then the punctuation they leave behind is tidied. May return an empty string.
    private static readonly Regex AliasList = new(@"S\d{1,3}(?:\s*(?:,|/|&|\band\b|\bor\b)\s*S\d{1,3})*", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromMilliseconds(200));
    private static readonly Regex AliasLead = new(@"(?:\b(?:like|such as|for example|for instance|e\.g\.|see|seen in|as in|as with|in|from|of|plants?)\s+)?(?:\(\s*)?\b" + AliasList + @"\b(?:\s*\))?", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromMilliseconds(200));

    public static string StripAliases(string text)
    {
        try
        {
            var t = AliasLead.Replace(text, " ");
            t = Regex.Replace(t, @"\(\s*\)", " ");
            t = Regex.Replace(t, @"\s+", " ");
            t = Regex.Replace(t, @"\s+([,.;:!?])", "$1");
            t = Regex.Replace(t, @"([,;:])\s*([.!?])", "$2");
            t = Regex.Replace(t, @"([,;:])(\s*[,;:])+", "$1");
            t = Regex.Replace(t, @"^[\s,;:\-]+|[\s,;:\-]+$", "");
            t = Regex.Replace(t, @"\s+(like|such as|for example|e\.g\.|see|as in|and|or|in|from|of)$", "", RegexOptions.IgnoreCase);
            return t.Trim();
        }
        catch (RegexMatchTimeoutException) { return ""; }
    }

    // A hint is useful when it says something: about 20 characters, and not just "judge the fruit".
    private static readonly Regex EmptyHint = new(@"^\W*(judge|check|rate|score)\s+(the\s+)?\w+(\s+\w+)?\W*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled, TimeSpan.FromMilliseconds(200));

    public static bool IsEmptyHint(string hint)
    {
        if (hint.Length < 20) return true;
        try { return EmptyHint.IsMatch(hint); } catch (RegexMatchTimeoutException) { return false; }
    }

    public static string DefaultHint(string kind) => kind switch
    {
        AiProposalKinds.Fruit => "Look at the fruit and compare it with the options.",
        AiProposalKinds.Leaf => "Look at the leaves and compare them with the options.",
        _ => "Look at the whole plant and compare it with the options.",
    };

    public static bool IsControlWord(string label) => ControlWords.Contains(AiText.Key(label));

    // ---- the sample ----

    // Plants are put in tag order (ordinal) and every k-th is taken, spread over the whole list, so two runs of the
    // same population agree. At most `size`; all of them when there are fewer.
    public static IReadOnlyList<string> PickSample(IEnumerable<(string PlantId, string Tag)> plantsWithPhotos, int size)
    {
        var ordered = plantsWithPhotos
            .OrderBy(p => p.Tag, StringComparer.Ordinal).ThenBy(p => p.PlantId, StringComparer.Ordinal)
            .Select(p => p.PlantId).ToList();
        if (size <= 0) return [];
        if (ordered.Count <= size) return ordered;
        var picked = new List<string>(size);
        for (var i = 0; i < size; i++) picked.Add(ordered[(int)((long)i * ordered.Count / size)]);
        return picked;
    }
}

// Parses and checks what the two stages return. Pure.
public static class AiProposalValidator
{
    private const int MaxDepth = 16;

    // ---- stage 1 ----

    // A description: every slot a short plain string, "can't tell" when missing or odd. Null when the answer is
    // unusable (not JSON, too big, or no slot says anything).
    public static Dictionary<string, string>? ParseDescription(string? json)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Length > AiOutputValidator.MaxJsonBytes) return null;
        JsonDocument doc;
        try { doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = MaxDepth }); }
        catch (JsonException) { return null; }

        using (doc)
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return null;
            var byKey = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
            foreach (var p in doc.RootElement.EnumerateObject()) byKey[p.Name] = p.Value;

            var result = new Dictionary<string, string>(StringComparer.Ordinal);
            var said = 0;
            foreach (var slot in AiDescribeSlots.Keys)
            {
                var value = AiPromptBuilder.CantTell;
                if (byKey.TryGetValue(slot, out var el) && el.ValueKind is JsonValueKind.String or JsonValueKind.Number)
                {
                    var text = AiText.Sanitize(el.ValueKind == JsonValueKind.String ? el.GetString() : el.GetRawText(), AiDescribeSlots.MaxValueLength);
                    if (text.Length > 0 && !AiProposalRules.HasUrlOrMarkup(text) && AiText.Key(text) != AiText.Key(AiPromptBuilder.CantTell))
                    {
                        value = text;
                        said++;
                    }
                }
                result[slot] = value;
            }
            return said == 0 ? null : result;
        }
    }

    public static string SerializeDescription(IReadOnlyDictionary<string, string> description) =>
        JsonSerializer.Serialize(description);

    public static Dictionary<string, string>? ReadStoredDescription(string? json)
    {
        if (string.IsNullOrEmpty(json)) return null;
        try { return JsonSerializer.Deserialize<Dictionary<string, string>>(json); }
        catch (JsonException) { return null; }
    }

    // ---- stage 2 ----

    public static AiSynthesisResult ValidateSynthesis(string? json, IReadOnlyList<AiSamplePlant> sample, IReadOnlyList<AiExistingTrait> existing)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Length > AiOutputValidator.MaxJsonBytes
            || System.Text.Encoding.UTF8.GetByteCount(json) > AiOutputValidator.MaxJsonBytes)
        {
            return AiSynthesisResult.Unusable;
        }
        JsonDocument doc;
        try { doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = MaxDepth }); }
        catch (JsonException) { return AiSynthesisResult.Unusable; }

        using (doc)
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Object
                || !doc.RootElement.TryGetProperty("traits", out var list) || list.ValueKind != JsonValueKind.Array)
            {
                return AiSynthesisResult.Unusable;
            }

            var byIndex = sample.ToDictionary(s => AiText.Key(s.Index), s => s.PlantId);
            var existingByKey = existing.ToDictionary(e => e.Key, e => e, StringComparer.Ordinal);
            var traits = new List<AiProposedTrait>();
            var usedNames = new HashSet<string>(StringComparer.Ordinal);
            var usedExisting = new HashSet<int>();
            var existingNames = existing.Select(e => AiText.Key(e.Name)).ToHashSet(StringComparer.Ordinal);
            var dropped = 0;

            // Never read more than a few times the cap, however long the array is.
            foreach (var entry in list.EnumerateArray().Take(AiProposalRules.MaxTraits * 3))
            {
                if (traits.Count == AiProposalRules.MaxTraits) { dropped++; continue; }
                var trait = ReadTrait(entry, byIndex, existingByKey, usedExisting, existingNames, sample, traits.Count + 1);
                if (trait is null || !usedNames.Add(AiText.Key(trait.Name))) { dropped++; continue; }
                traits.Add(trait);
            }

            var proposal = new AiProposal(traits, sample.Count);
            if (JsonSerializer.SerializeToUtf8Bytes(proposal, ProposalJson.Options).Length > AiProposalRules.MaxProposalBytes) return AiSynthesisResult.Unusable;
            return traits.Count == 0 ? AiSynthesisResult.Unusable : new AiSynthesisResult(true, proposal, dropped);
        }
    }

    private static string? Str(JsonElement obj, string name) =>
        obj.ValueKind == JsonValueKind.Object && obj.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;

    private static AiProposedTrait? ReadTrait(
        JsonElement entry, Dictionary<string, string> byIndex, Dictionary<string, AiExistingTrait> existingByKey, HashSet<int> usedExisting,
        HashSet<string> existingNames, IReadOnlyList<AiSamplePlant> sample, int number)
    {
        if (entry.ValueKind != JsonValueKind.Object) return null;

        var type = AiText.Key(Str(entry, "type"));
        if (type is not (Models.TraitTypes.Category or Models.TraitTypes.Scale or Models.TraitTypes.Boolean)) return null;

        var name = AiText.Sanitize(Str(entry, "name"), AiText.MaxName);
        if (name.Length == 0 || AiProposalRules.HasUrlOrMarkup(name) || AiProposalRules.MentionsDisease(name)) return null;

        var howToJudge = AiProposalRules.StripAliases(AiText.Sanitize(Str(entry, "how_to_judge"), AiProposalRules.MaxHowToJudgeLength));
        if (AiProposalRules.HasUrlOrMarkup(howToJudge) || AiProposalRules.MentionsDisease(howToJudge)) return null;

        var slot = AiText.Key(Str(entry, "based_on"));
        var kind = AiDescribeSlots.KindOf(slot);
        if (AiProposalRules.IsEmptyHint(howToJudge)) howToJudge = AiProposalRules.DefaultHint(kind);

        // A trait about a part of the plant most described plants do not show (fruit-only photos, leaf traits) is not
        // offered: more than half of the sample "can't tell" (or has no answer) for its source field.
        if (Array.IndexOf(AiDescribeSlots.Keys, slot) >= 0 && sample.Count > 0)
        {
            var blank = sample.Count(s => !s.Description.TryGetValue(slot, out var v) || string.IsNullOrWhiteSpace(v) || AiText.Key(v) == AiText.Key(AiPromptBuilder.CantTell));
            if (blank * 2 > sample.Count) return null;
        }

        // Options as the model gave them (examples are kept per label, for a reused trait too).
        var options = new List<AiProposedOption>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        if (type != Models.TraitTypes.Boolean)
        {
            if (!entry.TryGetProperty("options", out var raw) || raw.ValueKind != JsonValueKind.Array) return null;
            var count = 0;
            foreach (var o in raw.EnumerateArray())
            {
                if (++count > AiProposalRules.MaxOptions) return null; // too many options: the whole trait is dropped
                var label = AiText.Sanitize(Str(o, "label"), AiText.MaxLabel);
                if (label.Length == 0 || AiProposalRules.IsControlWord(label) || AiProposalRules.HasUrlOrMarkup(label)
                    || AiProposalRules.MentionsDisease(label) || !seen.Add(AiText.Key(label)))
                {
                    return null;
                }
                var note = AiProposalRules.StripAliases(AiText.Sanitize(Str(o, "note"), AiProposalRules.MaxNoteLength));
                if (AiProposalRules.HasUrlOrMarkup(note) || AiProposalRules.MentionsDisease(note)) return null;
                options.Add(new AiProposedOption(label, note.Length == 0 ? null : note, ExamplesOf(o, byIndex)));
            }
            if (options.Count < AiProposalRules.MinOptions) return null;
            // A trait the sample does not show at least twice (two options with an example plant) is not a trait
            // that varies in this population.
            if (options.Count(o => o.ExamplePlantIds.Count > 0) < 2) return null;
        }

        // A trait of the project the model chose to reuse: same type, and its own name, options and notes win. Only
        // when its options cover every option seen in the sample; otherwise it becomes a new trait (own name).
        var reuse = Str(entry, "reuse");
        if (!string.IsNullOrWhiteSpace(reuse) && existingByKey.TryGetValue(reuse.Trim(), out var ex)
            && ex.Type == type && !usedExisting.Contains(ex.Id)
            && options.All(o => ex.Options.Any(eo => AiText.Key(eo.Label) == AiText.Key(o.Label))))
        {
            usedExisting.Add(ex.Id);
            var reused = ex.Options.Select(eo =>
            {
                var match = options.FirstOrDefault(o => AiText.Key(o.Label) == AiText.Key(eo.Label));
                return new AiProposedOption(eo.Label, eo.Note, match?.ExamplePlantIds ?? []);
            }).ToList();
            var reusedHow = string.IsNullOrWhiteSpace(ex.HowToJudge) ? howToJudge : ex.HowToJudge;
            return new AiProposedTrait($"t{number}", ex.Name, ex.Type, kind, reusedHow, AiProposalKinds.LessReliable(kind), ex.Id, reused);
        }

        // A new trait never takes the name of a trait the project already has ("Colour" taken
        // gives "Fruit colour", then "Fruit colour 2".
        name = UniqueName(name, kind, existingNames.Contains);
        return new AiProposedTrait($"t{number}", name, type, kind, howToJudge,
            AiProposalKinds.LessReliable(kind), null, options);
    }

    private static string UniqueName(string name, string kind, Func<string, bool> taken)
    {
        if (!taken(AiText.Key(name))) return name;
        var prefixed = kind is AiProposalKinds.Fruit or AiProposalKinds.Leaf && !name.StartsWith(kind, StringComparison.OrdinalIgnoreCase)
            ? $"{char.ToUpperInvariant(kind[0])}{kind[1..]} {char.ToLowerInvariant(name[0])}{name[1..]}"
            : name;
        for (var n = 1; n < 50; n++)
        {
            var candidate = n == 1 ? prefixed : $"{prefixed} {n}";
            if (candidate.Length > AiText.MaxName) candidate = candidate[..AiText.MaxName].TrimEnd();
            if (!taken(AiText.Key(candidate))) return candidate;
        }
        return name;
    }

    // "S3" style references only; anything outside the sample is dropped, at most three, no repeats.
    private static IReadOnlyList<string> ExamplesOf(JsonElement option, Dictionary<string, string> byIndex)
    {
        var result = new List<string>();
        if (option.ValueKind != JsonValueKind.Object || !option.TryGetProperty("examples", out var arr) || arr.ValueKind != JsonValueKind.Array) return result;
        foreach (var e in arr.EnumerateArray().Take(AiProposalRules.MaxExamples * 3))
        {
            if (e.ValueKind != JsonValueKind.String) continue;
            if (byIndex.TryGetValue(AiText.Key(e.GetString()), out var plantId) && !result.Contains(plantId)) result.Add(plantId);
            if (result.Count == AiProposalRules.MaxExamples) break;
        }
        return result;
    }
}

// How a proposal is written to and read from ai_runs.proposal (camelCase, like every API body).
public static class ProposalJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public static string Serialize(AiProposal proposal) => JsonSerializer.Serialize(proposal, Options);

    public static AiProposal? Read(string? json)
    {
        if (string.IsNullOrEmpty(json)) return null;
        try { return JsonSerializer.Deserialize<AiProposal>(json, Options); }
        catch (JsonException) { return null; }
    }
}
