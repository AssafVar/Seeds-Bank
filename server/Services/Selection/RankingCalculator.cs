using System.Globalization;
using SeedsBank.Server.Models;

namespace SeedsBank.Server.Services.Selection;

// What a trait's state means for the ranking, in the breeder's terms.
public static class RankingTraitStates
{
    public const string Scored = "scored";
    // Weight (or a scale limit) set, but the trait has no direction: it cannot take part.
    public const string NoDirection = "no_direction";
    // Category trait with a weight but no wanted value.
    public const string NoDesiredValue = "no_desired_value";
    // Every surviving plant with a value has the same one: nothing to rank on.
    public const string SameForAll = "same_for_all";
    // No surviving plant has a value yet.
    public const string NoValues = "no_values";
    // Weight 0: only the limit (cut) is used.
    public const string CutOnly = "cut_only";
}

public static class CutRuleNames
{
    public const string BelowMin = "below_min";
    public const string AboveMax = "above_max";
    public const string WorseThanLevel = "worse_than_level";
    public const string NotRequired = "not_required";
}

public sealed record OptionSpec(int Id, string Label, int Position);

// One trait's targets, read from the database (never from a request).
public sealed record TraitSpec(
    int TraitId, string Name, string Type, string? Direction, int Weight,
    int? DesiredOptionId, decimal? CutMin, decimal? CutMax, int? CutOptionId, bool? CutBool,
    IReadOnlyList<OptionSpec> Options);

// A plant's latest confirmed value of one trait (the field of its type is set).
public sealed record PlantValue(decimal? Number, bool? Bool, int? OptionId);

public sealed record PlantValues(string PlantId, string Tag, IReadOnlyDictionary<int, PlantValue> Values);

public sealed record TraitOutcome(int TraitId, string Name, string Type, int Weight, string State);
public sealed record MissingTrait(int TraitId, string Name);
public sealed record Contribution(int TraitId, int Weight, decimal Score, object? Value, string? OptionLabel);
public sealed record CutReason(int TraitId, string TraitName, string Rule, string ValueLabel, string LimitLabel);

public sealed record PlantOutcome(
    string PlantId, string Tag, int? Rank, decimal? Score, bool Incomplete,
    IReadOnlyList<MissingTrait> Missing, IReadOnlyList<Contribution> Contributions, IReadOnlyList<CutReason> CutReasons)
{
    public bool IsCut => CutReasons.Count > 0;
}

// Ranked: survivors, best first. Cut: plants that failed a limit, in the input
// order. InputOrder: every plant in the input order (tag order).
public sealed record RankingResult(
    IReadOnlyList<TraitOutcome> Traits, IReadOnlyList<PlantOutcome> Ranked,
    IReadOnlyList<PlantOutcome> Cut, IReadOnlyList<PlantOutcome> InputOrder, int ScoredTraitCount);

// Pure: limits first, then a weighted 0-100 score over the survivors. No
// database, nothing stored. Plants come in tag order; that order breaks ties.
public static class RankingCalculator
{
    public static RankingResult Calculate(IReadOnlyList<TraitSpec> traits, IReadOnlyList<PlantValues> plants)
    {
        var plans = traits.Where(t => t.Type != TraitTypes.Text && (t.Weight > 0 || HasLimit(t))).Select(Plan).ToList();

        // 1. Limits: a plant failing any active limit is cut; all reasons are listed.
        var cutReasons = new List<CutReason>?[plants.Count];
        foreach (var plan in plans.Where(p => p.CutActive))
        {
            for (var i = 0; i < plants.Count; i++)
            {
                if (!TryValue(plan.Spec, plants[i], out var value)) continue; // missing: not cut
                var reason = CheckLimit(plan.Spec, plan.Direction, value);
                if (reason is not null) (cutReasons[i] ??= new List<CutReason>()).Add(reason);
            }
        }

        // 2. Scaling over the survivors only.
        var scores = new Dictionary<int, decimal>?[plants.Count];
        foreach (var plan in plans.Where(p => p.CanScore))
        {
            var raws = new List<(int Index, decimal Raw)>();
            for (var i = 0; i < plants.Count; i++)
            {
                if (cutReasons[i] is not null) continue;
                if (TryValue(plan.Spec, plants[i], out var value)) raws.Add((i, Raw(plan.Spec, value)));
            }

            if (raws.Count == 0) { plan.State = RankingTraitStates.NoValues; continue; }
            var min = raws.Min(r => r.Raw);
            var max = raws.Max(r => r.Raw);
            if (max == min) { plan.State = RankingTraitStates.SameForAll; continue; }

            plan.State = RankingTraitStates.Scored;
            var flip = plan.Direction == TraitDirections.Lower;
            foreach (var (index, raw) in raws)
            {
                var score = (raw - min) / (max - min) * 100m;
                (scores[index] ??= new Dictionary<int, decimal>())[plan.Spec.TraitId] = flip ? 100m - score : score;
            }
        }

        // 3. Totals, missing lists and the order.
        var scoredPlans = plans.Where(p => p.State == RankingTraitStates.Scored).ToList();
        var outcomes = new PlantOutcome[plants.Count];
        var survivors = new List<int>();
        for (var i = 0; i < plants.Count; i++)
        {
            var plant = plants[i];
            var missing = plans
                .Where(p => (p.CanScore || p.CutActive) && !TryValue(p.Spec, plant, out _))
                .Select(p => new MissingTrait(p.Spec.TraitId, p.Spec.Name)).ToList();

            if (cutReasons[i] is { } reasons)
            {
                outcomes[i] = new PlantOutcome(plant.PlantId, plant.Tag, null, null, missing.Count > 0, missing, Array.Empty<Contribution>(), reasons);
                continue;
            }

            var contributions = new List<Contribution>();
            decimal weighted = 0, weights = 0;
            foreach (var plan in scoredPlans)
            {
                if (scores[i] is null || !scores[i]!.TryGetValue(plan.Spec.TraitId, out var score)) continue;
                weighted += plan.Spec.Weight * score;
                weights += plan.Spec.Weight;
                TryValue(plan.Spec, plant, out var value);
                contributions.Add(new Contribution(plan.Spec.TraitId, plan.Spec.Weight, Round(score), ValueOf(plan.Spec, value),
                    value.OptionId is { } id ? plan.Spec.Options.FirstOrDefault(o => o.Id == id)?.Label : null));
            }

            var total = weights > 0 ? Round(weighted / weights) : (decimal?)null;
            outcomes[i] = new PlantOutcome(plant.PlantId, plant.Tag, null, total, missing.Count > 0, missing, contributions, Array.Empty<CutReason>());
            survivors.Add(i);
        }

        // Score high to low (no score last), complete before incomplete, then
        // the input (tag) order.
        var order = survivors
            .OrderBy(i => outcomes[i].Score is null)
            .ThenByDescending(i => outcomes[i].Score ?? 0m)
            .ThenBy(i => outcomes[i].Incomplete)
            .ThenBy(i => i)
            .ToList();
        var ranked = new List<PlantOutcome>(order.Count);
        for (var r = 0; r < order.Count; r++)
        {
            outcomes[order[r]] = outcomes[order[r]] with { Rank = r + 1 };
            ranked.Add(outcomes[order[r]]);
        }

        return new RankingResult(
            plans.Select(p => new TraitOutcome(p.Spec.TraitId, p.Spec.Name, p.Spec.Type, p.Spec.Weight, p.State)).ToList(),
            ranked,
            outcomes.Where(o => o.IsCut).ToList(),
            outcomes,
            scoredPlans.Count);
    }

    // ---- per trait ----

    private sealed class TraitPlan
    {
        public TraitPlan(TraitSpec spec) => Spec = spec;
        public TraitSpec Spec { get; }
        public string? Direction { get; init; }
        public bool CanScore { get; init; }
        public bool CutActive { get; init; }
        public string State { get; set; } = RankingTraitStates.CutOnly;
    }

    private static bool HasLimit(TraitSpec t) =>
        t.CutMin is not null || t.CutMax is not null || t.CutOptionId is not null || t.CutBool is not null;

    private static TraitPlan Plan(TraitSpec t)
    {
        var direction = t.Direction is TraitDirections.Higher or TraitDirections.Lower ? t.Direction : null;
        var needsDirection = TraitDirections.Allowed(t.Type);
        var canScore = t.Weight > 0 && (!needsDirection || direction is not null)
            && (t.Type != TraitTypes.Category || t.DesiredOptionId is not null);

        // The scale limit follows the direction, so it is off without one.
        var cutActive = t.Type switch
        {
            TraitTypes.Number => t.CutMin is not null || t.CutMax is not null,
            TraitTypes.Scale => t.CutOptionId is not null && direction is not null,
            TraitTypes.Category => t.CutOptionId is not null,
            TraitTypes.Boolean => t.CutBool is not null,
            _ => false,
        };

        var plan = new TraitPlan(t) { Direction = direction, CanScore = canScore, CutActive = cutActive };
        if (t.Weight > 0 && needsDirection && direction is null) plan.State = RankingTraitStates.NoDirection;
        else if (t.Weight > 0 && t.Type == TraitTypes.Category && t.DesiredOptionId is null) plan.State = RankingTraitStates.NoDesiredValue;
        else if (t.Weight == 0 && t.Type == TraitTypes.Scale && t.CutOptionId is not null && direction is null) plan.State = RankingTraitStates.NoDirection;
        return plan;
    }

    // The plant's value of the trait in the shape its type uses.
    private static bool TryValue(TraitSpec trait, PlantValues plant, out PlantValue value)
    {
        value = null!;
        if (!plant.Values.TryGetValue(trait.TraitId, out var found)) return false;
        var ok = trait.Type switch
        {
            TraitTypes.Number => found.Number is not null,
            TraitTypes.Boolean => found.Bool is not null,
            TraitTypes.Scale or TraitTypes.Category => found.OptionId is { } id && trait.Options.Any(o => o.Id == id),
            _ => false,
        };
        if (ok) value = found;
        return ok;
    }

    private static decimal Raw(TraitSpec trait, PlantValue value) => trait.Type switch
    {
        TraitTypes.Number => value.Number!.Value,
        TraitTypes.Boolean => value.Bool == true ? 1m : 0m,
        TraitTypes.Scale => trait.Options.First(o => o.Id == value.OptionId).Position,
        _ => value.OptionId == trait.DesiredOptionId ? 1m : 0m,
    };

    private static object? ValueOf(TraitSpec trait, PlantValue? value) => trait.Type switch
    {
        TraitTypes.Number => value?.Number,
        TraitTypes.Boolean => value?.Bool,
        _ => null,
    };

    private static CutReason? CheckLimit(TraitSpec t, string? direction, PlantValue value)
    {
        switch (t.Type)
        {
            case TraitTypes.Number:
                if (t.CutMin is { } min && value.Number < min)
                    return new CutReason(t.TraitId, t.Name, CutRuleNames.BelowMin, Number(value.Number!.Value), Number(min));
                if (t.CutMax is { } max && value.Number > max)
                    return new CutReason(t.TraitId, t.Name, CutRuleNames.AboveMax, Number(value.Number!.Value), Number(max));
                return null;
            case TraitTypes.Scale:
            {
                var level = t.Options.First(o => o.Id == t.CutOptionId);
                var own = t.Options.First(o => o.Id == value.OptionId);
                var worse = direction == TraitDirections.Higher ? own.Position < level.Position : own.Position > level.Position;
                return worse ? new CutReason(t.TraitId, t.Name, CutRuleNames.WorseThanLevel, own.Label, level.Label) : null;
            }
            case TraitTypes.Category:
            {
                if (value.OptionId == t.CutOptionId) return null;
                return new CutReason(t.TraitId, t.Name, CutRuleNames.NotRequired,
                    t.Options.First(o => o.Id == value.OptionId).Label, t.Options.First(o => o.Id == t.CutOptionId).Label);
            }
            case TraitTypes.Boolean:
                return value.Bool == t.CutBool
                    ? null
                    : new CutReason(t.TraitId, t.Name, CutRuleNames.NotRequired, YesNo(value.Bool == true), YesNo(t.CutBool == true));
            default:
                return null;
        }
    }

    private static string Number(decimal n) => n.ToString("0.######", CultureInfo.InvariantCulture);
    private static string YesNo(bool b) => b ? "yes" : "no";
    private static decimal Round(decimal d) => Math.Round(d, 1, MidpointRounding.AwayFromZero);
}
