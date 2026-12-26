using System.Text.Json;

namespace SeedsBank.Server.Services.Ai;

// One accepted answer. OptionId for scale/category, BoolValue for boolean. The trait comes from the caller's
// specs, never from the model's text.
public sealed record AiAnswer(int TraitId, int? OptionId, bool? BoolValue, string Confidence, string Reason);

// Parsed = false means the whole answer is unusable ("no suggestion").
public sealed record AiValidation(bool Parsed, IReadOnlyList<AiAnswer> Answers, int CantTell, int Invalid)
{
    public static readonly AiValidation Unusable = new(false, [], 0, 0);
}

// Checks the model's JSON against the traits that were asked about. Pure. Everything the model says is untrusted:
// only a value from the enum, a known confidence and a cleaned reason survive; anything else is dropped.
public static class AiOutputValidator
{
    public const int MaxJsonBytes = 64 * 1024;
    private const int MaxDepth = 16;

    public static AiValidation Validate(string? json, IReadOnlyList<AiTraitSpec> traits)
    {
        if (string.IsNullOrWhiteSpace(json) || json.Length > MaxJsonBytes
            || System.Text.Encoding.UTF8.GetByteCount(json) > MaxJsonBytes)
        {
            return AiValidation.Unusable;
        }

        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = MaxDepth });
        }
        catch (JsonException)
        {
            return AiValidation.Unusable;
        }

        using (doc)
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return AiValidation.Unusable;

            // Duplicate keys: the last one wins. Extra keys (traits not asked about) are never looked at.
            var byKey = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
            foreach (var p in doc.RootElement.EnumerateObject()) byKey[p.Name] = p.Value;

            var answers = new List<AiAnswer>();
            int cantTell = 0, invalid = 0;
            var seen = new HashSet<int>();

            foreach (var trait in traits)
            {
                if (!seen.Add(trait.Id)) continue;
                if (!byKey.TryGetValue(AiPromptBuilder.KeyFor(trait.Id), out var entry) || entry.ValueKind != JsonValueKind.Object)
                {
                    invalid++;
                    continue;
                }

                var fields = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
                foreach (var p in entry.EnumerateObject()) fields[p.Name] = p.Value;

                if (!fields.TryGetValue("value", out var valueEl) || valueEl.ValueKind != JsonValueKind.String)
                {
                    invalid++;
                    continue;
                }
                var value = AiText.Key(valueEl.GetString());
                if (value == AiText.Key(AiPromptBuilder.CantTell))
                {
                    cantTell++;
                    continue;
                }

                int? optionId = null;
                bool? boolValue = null;
                if (trait.Type == AiTraitType.Boolean)
                {
                    if (value == AiPromptBuilder.Yes) boolValue = true;
                    else if (value == AiPromptBuilder.No) boolValue = false;
                }
                else
                {
                    // Only this trait's own (cleaned) options count; a label of another trait matches nothing.
                    foreach (var o in AiPromptBuilder.CleanOptions(trait))
                    {
                        if (AiText.Key(o.Label) == value) { optionId = o.Id; break; }
                    }
                }
                if (optionId is null && boolValue is null) { invalid++; continue; }

                var confidence = fields.TryGetValue("confidence", out var c) && c.ValueKind == JsonValueKind.String
                    ? c.GetString()?.Trim().ToLowerInvariant()
                    : null;
                if (confidence is null || Array.IndexOf(AiPromptBuilder.Confidences, confidence) < 0) { invalid++; continue; }

                var reason = fields.TryGetValue("reason", out var r) && r.ValueKind == JsonValueKind.String
                    ? AiText.Sanitize(r.GetString(), AiText.MaxReason)
                    : "";

                answers.Add(new AiAnswer(trait.Id, optionId, boolValue, confidence, reason));
            }

            return new AiValidation(true, answers, cantTell, invalid);
        }
    }
}
