using System.Text.Json;
using SeedsBank.Server.DTOs;
using SeedsBank.Server.Models;
using SeedsBank.Server.Services.Pedigree;

namespace SeedsBank.Server.Services;

// What an observation stores: exactly one of the four is set.
public readonly record struct ObservationValue(decimal? Number, string? Text, bool? Bool, int? OptionId);

// The rules for trait definitions and observation values. Pure (no database).
// A value is read by its JSON kind: a string "5" is not the number 5, whatever
// the serializer's number handling is.
public static class TraitValueRules
{
    public const int MaxTraitsPerProject = 100;
    public const int MaxOptionsPerTrait = 30;
    public const int MaxNameLength = 100;
    public const int MaxUnitLength = 20;
    public const int MaxTextValueLength = 500;
    public const int MaxNoteLength = 500;
    public const int MaxObservationsPerRequest = 50;

    // Numbers must fit numeric(18,6): at most 12 integer digits, 6 decimals.
    public const decimal NumberLimit = 1_000_000_000_000m;
    public const int NumberScale = 6;

    // ---- definitions ----

    public static string ValidateName(string? name)
    {
        var trimmed = name?.Trim() ?? string.Empty;
        if (trimmed.Length < 1 || trimmed.Length > MaxNameLength || InputRules.HasInvisibleOrControl(trimmed))
        {
            throw Invalid("name", "A trait name is 1 to 100 characters of plain text.");
        }
        return trimmed;
    }

    public static string ValidateType(string? type) =>
        type is not null && TraitTypes.All.Contains(type)
            ? type
            : throw Invalid("type", "The type must be number, scale, category, boolean or text.");

    public static string? ValidateUnit(string type, string? unit)
    {
        var trimmed = unit?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (type != TraitTypes.Number) throw Invalid("unit", "Only a number trait has a unit.");
        if (trimmed.Length > MaxUnitLength || InputRules.HasInvisibleOrControl(trimmed))
        {
            throw Invalid("unit", "A unit is up to 20 characters of plain text.");
        }
        return trimmed;
    }

    public static (decimal? Min, decimal? Max) ValidateRange(string type, decimal? min, decimal? max)
    {
        if (min is null && max is null) return (null, null);
        if (type != TraitTypes.Number) throw Invalid(min is not null ? "min" : "max", "Only a number trait has a minimum or maximum.");
        if (min is { } lo && !FitsNumber(lo)) throw Invalid("min", "The minimum is too large.");
        if (max is { } hi && !FitsNumber(hi)) throw Invalid("max", "The maximum is too large.");
        min = min is { } a ? Math.Round(a, NumberScale, MidpointRounding.AwayFromZero) : null;
        max = max is { } b ? Math.Round(b, NumberScale, MidpointRounding.AwayFromZero) : null;
        if (min is not null && max is not null && min > max) throw Invalid("min", "The minimum cannot be above the maximum.");
        return (min, max);
    }

    public static string? ValidateDirection(string type, string? direction)
    {
        if (string.IsNullOrWhiteSpace(direction)) return null;
        if (!TraitDirections.All.Contains(direction)) throw Invalid("direction", "The direction must be higher, lower or none.");
        if (!TraitDirections.Allowed(type)) throw Invalid("direction", "A direction applies to number, scale and boolean traits.");
        return direction;
    }

    // ---- AI suggestions (step 9) ----

    public const int MaxAiNoteLength = 300;

    // A photo can give a choice or a yes/no, never a measured number or free text.
    public static bool AiAllowed(string type) => type is TraitTypes.Scale or TraitTypes.Category or TraitTypes.Boolean;

    public static void ValidateAiSuggest(string type, bool aiSuggest)
    {
        if (aiSuggest && !AiAllowed(type))
        {
            throw new PedigreeException("aiSuggest", PedigreeCodes.AiTraitType,
                "The AI can only suggest scale, category or yes/no traits. A photo cannot give a number or text.");
        }
    }

    // A hint for the model (trait "how to judge" or an option note): trimmed, empty is none, plain text, 300 characters.
    public static string? ValidateAiText(string? text, string field)
    {
        var trimmed = text?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (trimmed.Length > MaxAiNoteLength || InputRules.HasInvisibleOrControl(trimmed))
        {
            throw Invalid(field, "That note is up to 300 characters of plain text.");
        }
        return trimmed;
    }

    // Whether a trait's current options (in position order) are the options a proposal item wants: a scale in the same
    // order (it is a ranking), a category as a set. Labels compare case-insensitively (the column is citext).
    public static bool SameOptions(string type, IReadOnlyList<string> current, IReadOnlyList<string> wanted)
    {
        if (current.Count != wanted.Count) return false;
        var a = current.Select(l => l.Trim()).ToList();
        var b = wanted.Select(l => l.Trim()).ToList();
        if (type != TraitTypes.Scale)
        {
            a = a.Order(StringComparer.OrdinalIgnoreCase).ToList();
            b = b.Order(StringComparer.OrdinalIgnoreCase).ToList();
        }
        return a.SequenceEqual(b, StringComparer.OrdinalIgnoreCase);
    }

    // Trimmed labels, 1..100 characters, no duplicates (case-insensitive: the
    // column is citext), within the per-type minimum and the cap.
    public static List<string> ValidateOptionLabels(string type, IReadOnlyList<string?> labels)
    {
        if (!TraitTypes.UsesOptions(type))
        {
            if (labels.Count > 0) throw Invalid("options", "Only a scale or category trait has options.");
            return new List<string>();
        }

        var minimum = type == TraitTypes.Scale ? 2 : 1;
        if (labels.Count < minimum)
        {
            throw Invalid("options", type == TraitTypes.Scale ? "A scale needs at least 2 levels." : "A category trait needs at least 1 option.");
        }
        if (labels.Count > MaxOptionsPerTrait) throw Invalid("options", "A trait has at most 30 options.");

        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<string>(labels.Count);
        foreach (var label in labels)
        {
            var trimmed = label?.Trim() ?? string.Empty;
            if (trimmed.Length < 1 || trimmed.Length > MaxNameLength || InputRules.HasInvisibleOrControl(trimmed))
            {
                throw Invalid("options", "An option is 1 to 100 characters of plain text.");
            }
            if (!seen.Add(trimmed)) throw Invalid("options", "Two options have the same name.");
            result.Add(trimmed);
        }
        return result;
    }

    // ---- selection targets ----

    // The targets of one trait, checked against its type and its own options.
    // Every field is replaced (a field left out clears it).
    public static ValidTarget ValidateTarget(TraitDefinition trait, TraitTargetRequest request)
    {
        var type = trait.Type;
        if (request.Weight is < 0 or > 5) throw Invalid("weight", "The weight is 0 to 5.");
        if (request.Weight > 0 && type == TraitTypes.Text) throw Invalid("weight", "A text trait does not take part in the ranking.");

        if (request.DesiredOptionId is not null && type != TraitTypes.Category)
        {
            throw Invalid("desiredOptionId", "Only a category trait has a wanted value.");
        }
        if (request.CutMin is not null && type != TraitTypes.Number) throw Invalid("cutMin", "Only a number trait has a lowest allowed value.");
        if (request.CutMax is not null && type != TraitTypes.Number) throw Invalid("cutMax", "Only a number trait has a highest allowed value.");
        if (request.CutBool is not null && type != TraitTypes.Boolean) throw Invalid("cutBool", "Only a yes/no trait has a required answer.");
        if (request.CutOptionId is not null && !TraitTypes.UsesOptions(type))
        {
            throw Invalid("cutOptionId", "Only a scale or category trait has a level or option limit.");
        }

        if (request.CutMin is { } lo && !FitsNumber(lo)) throw new PedigreeException("cutMin", PedigreeCodes.OutOfRange, "That number is too large.");
        if (request.CutMax is { } hi && !FitsNumber(hi)) throw new PedigreeException("cutMax", PedigreeCodes.OutOfRange, "That number is too large.");
        var min = request.CutMin is { } a ? Math.Round(a, NumberScale, MidpointRounding.AwayFromZero) : (decimal?)null;
        var max = request.CutMax is { } b ? Math.Round(b, NumberScale, MidpointRounding.AwayFromZero) : (decimal?)null;
        if (min is not null && !FitsNumber(min.Value)) throw new PedigreeException("cutMin", PedigreeCodes.OutOfRange, "That number is too large.");
        if (max is not null && !FitsNumber(max.Value)) throw new PedigreeException("cutMax", PedigreeCodes.OutOfRange, "That number is too large.");
        if (min is not null && max is not null && min > max) throw Invalid("cutMin", "The lowest allowed value cannot be above the highest.");

        if (request.DesiredOptionId is { } desired && trait.Options.All(o => o.Id != desired))
        {
            throw new PedigreeException("desiredOptionId", PedigreeCodes.InvalidOption, "That option does not belong to this trait.");
        }
        if (request.CutOptionId is { } cut && trait.Options.All(o => o.Id != cut))
        {
            throw new PedigreeException("cutOptionId", PedigreeCodes.InvalidOption, "That option does not belong to this trait.");
        }

        return new ValidTarget((short)request.Weight, request.DesiredOptionId, min, max, request.CutOptionId, request.CutBool);
    }

    public sealed record ValidTarget(short Weight, int? DesiredOptionId, decimal? CutMin, decimal? CutMax, int? CutOptionId, bool? CutBool);

    // ---- observations ----

    public static string ValidateSource(string? source, string field)
    {
        if (string.IsNullOrWhiteSpace(source)) return ObservationSources.Typed;
        return ObservationSources.Writable.Contains(source)
            ? source
            : throw new PedigreeException(field, PedigreeCodes.InvalidSource, "The source must be typed or measured.");
    }

    // observed_on up to UTC today + 1 day (a breeder east of UTC is already tomorrow).
    public static DateOnly ValidateDate(DateOnly? date, string field, DateOnly utcToday)
    {
        var value = date ?? utcToday;
        if (value > utcToday.AddDays(1))
        {
            throw new PedigreeException(field, PedigreeCodes.FutureDate, "The date cannot be in the future.");
        }
        if (value.Year < InputRules.MinYear) throw Invalid(field, "The date is too far in the past.");
        return value;
    }

    public static string? ValidateNote(string? note, string field)
    {
        var trimmed = note?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (trimmed.Length > MaxNoteLength || InputRules.HasInvisibleOrControl(trimmed))
        {
            throw Invalid(field, "A note is up to 500 characters of plain text.");
        }
        return trimmed;
    }

    // Reads the value for the trait's type. prefix is the request path of the
    // item ("items[2]") or empty for a single-value request.
    public static ObservationValue ReadValue(TraitDefinition trait, JsonElement? value, int? optionId, string prefix) =>
        ReadValue(trait, value, optionId, prefix, checkLimits: true);

    // checkLimits false reads the value by its type only (no option membership, no min/max): for comparing a
    // retried item with the row it already stored, whose limits may have changed since.
    public static ObservationValue ReadValue(TraitDefinition trait, JsonElement? value, int? optionId, string prefix, bool checkLimits)
    {
        var valueField = prefix.Length == 0 ? "value" : prefix + ".value";
        var optionField = prefix.Length == 0 ? "optionId" : prefix + ".optionId";
        var json = value is { ValueKind: not JsonValueKind.Null and not JsonValueKind.Undefined } v ? v : (JsonElement?)null;

        if (TraitTypes.UsesOptions(trait.Type))
        {
            if (json is not null) throw Invalid(valueField, "A scale or category value is chosen with optionId, not value.");
            if (optionId is null) throw Invalid(optionField, "Choose one of the options.");
            if (checkLimits && trait.Options.All(o => o.Id != optionId)) throw new PedigreeException(optionField, PedigreeCodes.InvalidOption, "That option does not belong to this trait.");
            return new ObservationValue(null, null, null, optionId);
        }

        if (optionId is not null) throw Invalid(optionField, "This trait has no options.");
        if (json is not { } element) throw Invalid(valueField, "A value is required.");

        switch (trait.Type)
        {
            case TraitTypes.Number:
                if (element.ValueKind != JsonValueKind.Number) throw Invalid(valueField, "The value must be a number.");
                if (!element.TryGetDecimal(out var number) || !FitsNumber(number))
                {
                    throw new PedigreeException(valueField, PedigreeCodes.OutOfRange, "That number is too large.");
                }
                number = Math.Round(number, NumberScale, MidpointRounding.AwayFromZero);
                if (!FitsNumber(number)) throw new PedigreeException(valueField, PedigreeCodes.OutOfRange, "That number is too large.");
                if (checkLimits && ((trait.MinValue is { } min && number < min) || (trait.MaxValue is { } max && number > max)))
                {
                    throw new PedigreeException(valueField, PedigreeCodes.OutOfRange, RangeMessage(trait));
                }
                return new ObservationValue(number, null, null, null);

            case TraitTypes.Boolean:
                return element.ValueKind switch
                {
                    JsonValueKind.True => new ObservationValue(null, null, true, null),
                    JsonValueKind.False => new ObservationValue(null, null, false, null),
                    _ => throw Invalid(valueField, "The value must be true or false."),
                };

            default: // text
                if (element.ValueKind != JsonValueKind.String) throw Invalid(valueField, "The value must be text.");
                string text;
                try
                {
                    text = element.GetString()?.Trim() ?? string.Empty;
                }
                catch (InvalidOperationException)
                {
                    // A string that is not valid Unicode (a lone surrogate escape).
                    throw Invalid(valueField, "The value is 1 to 500 characters of plain text.");
                }
                if (text.Length < 1 || text.Length > MaxTextValueLength || InputRules.HasInvisibleOrControl(text))
                {
                    throw Invalid(valueField, "The value is 1 to 500 characters of plain text.");
                }
                return new ObservationValue(null, text, null, null);
        }
    }

    // The number as JSON should read 12.5, not 12.500000.
    public static decimal Normalize(decimal value) => value / 1.000000000000000000000000000000000m;

    // The stored value as the client sees it (null for an option value).
    public static object? ValueOf(PlantObservation o) =>
        o.NumericValue is { } n ? Normalize(n) : o.TextValue is not null ? o.TextValue : o.BoolValue is { } b ? b : null;

    private static bool FitsNumber(decimal value) => Math.Abs(value) < NumberLimit;

    private static string RangeMessage(TraitDefinition trait) =>
        (trait.MinValue, trait.MaxValue) switch
        {
            ({ } lo, { } hi) => $"The value must be between {Normalize(lo)} and {Normalize(hi)}.",
            ({ } lo, null) => $"The value must be at least {Normalize(lo)}.",
            (null, { } hi) => $"The value must be at most {Normalize(hi)}.",
            _ => "The value is out of range.",
        };

    private static PedigreeException Invalid(string field, string message) =>
        new(field, PedigreeCodes.InvalidInput, message);
}
