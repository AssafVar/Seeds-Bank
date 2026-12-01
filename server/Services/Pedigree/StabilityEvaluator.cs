namespace SeedsBank.Server.Services.Pedigree;

// All thresholds in one place.
public static class StabilityRules
{
    // A trait is judged in a generation only when at least this many plants have a value for it.
    public const int MinScoredPlants = 3;

    // At most this share of the scored plants may differ from the modal value.
    public const decimal MaxOffTypeFraction = 0.10m;

    // Numeric traits: a value differing from the median by more than this
    // share is off-type; two medians within this share count as the same.
    public const double NumericTolerance = 0.15;

    // The newest this-many generations must both be uniform and agree.
    public const int MinConsecutivePopulations = 2;
}

public static class StabilityStates
{
    public const string Stable = "stable";
    public const string LooksStable = "looksStable";
    public const string Segregating = "segregating";
    public const string None = "none";
}

// One plant's latest value of one trait. Numbers carry Number; category,
// scale and boolean values carry Category (the option id, or "true"/"false").
// Text traits never reach the evaluator.
public sealed record TraitValue(int TraitId, double? Number, string? Category)
{
    public static TraitValue OfNumber(int traitId, double number) => new(traitId, number, null);
    public static TraitValue OfCategory(int traitId, string category) => new(traitId, null, category);
}

// The traits one plant has a value for (it may have none, or only some).
public sealed record PlantTraits(IReadOnlyList<TraitValue> Values);

// All plants of one generation (populations merged, across a rename chain).
public sealed record GenerationSample(string Label, int Generation, IReadOnlyList<PlantTraits> Plants);

public sealed record StabilityResult(string State, bool LooksStable, IReadOnlyList<string> GenerationsJudged);

// Pure: "looks stable" from per-trait values, no database.
public static class StabilityEvaluator
{
    public static StabilityResult Evaluate(bool isFounders, bool isMarkedStable, IReadOnlyList<GenerationSample> generations)
    {
        if (isFounders) return new StabilityResult(StabilityStates.None, false, Array.Empty<string>());

        var newest = Merge(generations)
            .Where(g => g.Plants.Count > 0)
            .OrderByDescending(g => g.Generation)
            .ToList();

        var judged = newest.Take(StabilityRules.MinConsecutivePopulations).ToList();
        var labels = judged.Select(g => g.Label).ToList();
        var enough = newest.Count >= StabilityRules.MinConsecutivePopulations;
        var looks = enough && LooksStable(judged);

        if (isMarkedStable) return new StabilityResult(StabilityStates.Stable, looks, labels);
        if (!enough) return new StabilityResult(StabilityStates.None, false, Array.Empty<string>());
        return new StabilityResult(looks ? StabilityStates.LooksStable : StabilityStates.Segregating, looks, labels);
    }

    // Samples with the same generation number become one (across the chain).
    public static IReadOnlyList<GenerationSample> Merge(IEnumerable<GenerationSample> samples) =>
        samples
            .GroupBy(s => s.Generation)
            .Select(g => new GenerationSample(g.First().Label, g.Key, g.SelectMany(s => s.Plants).ToList()))
            .ToList();

    private static bool LooksStable(IReadOnlyList<GenerationSample> judged)
    {
        var summaries = judged.Select(Summarise).ToList();
        if (summaries.Any(s => s is null)) return false;

        var first = summaries[0]!;
        return summaries.Skip(1).All(s => AgreeOnEveryTrait(first, s!));
    }

    private sealed record TraitSummary(bool Numeric, string? ModalCategory, double Median);

    // Each trait is judged on its own, on the plants that have a value for it;
    // a trait with too few valued plants is not judged. Null when the
    // generation is not uniform, or when no trait could be judged at all.
    private static Dictionary<int, TraitSummary>? Summarise(GenerationSample sample)
    {
        var result = new Dictionary<int, TraitSummary>();

        foreach (var trait in sample.Plants.SelectMany(p => p.Values).GroupBy(v => v.TraitId))
        {
            // A plant counts once per trait.
            var values = trait.ToList();
            if (values.Count < StabilityRules.MinScoredPlants) continue;

            int off;
            TraitSummary summary;
            if (values.All(v => v.Number is not null))
            {
                var list = values.Select(v => v.Number!.Value).OrderBy(n => n).ToList();
                var median = Median(list);
                off = list.Count(n => !WithinTolerance(n, median));
                summary = new TraitSummary(true, null, median);
            }
            else
            {
                var modal = values
                    .Select(v => v.Category ?? string.Empty)
                    .GroupBy(v => v)
                    .OrderByDescending(g => g.Count())
                    .ThenBy(g => g.Key, StringComparer.Ordinal)
                    .First();
                off = values.Count - modal.Count();
                summary = new TraitSummary(false, modal.Key, 0);
            }

            if (off > StabilityRules.MaxOffTypeFraction * values.Count) return null;
            result[trait.Key] = summary;
        }

        return result.Count == 0 ? null : result;
    }

    // Every trait judged in both generations must agree; at least one must be
    // judged in both, so two generations scored on different traits are not
    // called stable.
    private static bool AgreeOnEveryTrait(Dictionary<int, TraitSummary> a, Dictionary<int, TraitSummary> b)
    {
        var common = 0;
        foreach (var (id, x) in a)
        {
            if (!b.TryGetValue(id, out var y)) continue;
            common++;
            if (x.Numeric != y.Numeric) return false;
            var same = x.Numeric ? WithinTolerance(x.Median, y.Median) : x.ModalCategory == y.ModalCategory;
            if (!same) return false;
        }
        return common > 0;
    }

    private static bool WithinTolerance(double value, double reference)
    {
        var scale = Math.Max(Math.Abs(value), Math.Abs(reference));
        if (scale == 0) return true;
        return Math.Abs(value - reference) / scale <= StabilityRules.NumericTolerance;
    }

    private static double Median(List<double> sorted)
    {
        var mid = sorted.Count / 2;
        return sorted.Count % 2 == 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
}
