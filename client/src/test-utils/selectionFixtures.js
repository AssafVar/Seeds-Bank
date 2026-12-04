// Builders for the ranking endpoint's camelCase DTOs.
export const rankedTrait = (over = {}) => ({
  traitId: 1,
  name: "Fruit weight",
  type: "number",
  weight: 3,
  direction: "higher",
  desiredLabel: null,
  state: "scored",
  ...over,
});

export const decisionOf = (decision, over = {}) => ({ decision, note: null, decidedAt: "2026-11-20T10:00:00Z", rankingChanged: false, ...over });

export const rankedItem = (n, over = {}) => ({
  plantId: `pl-${n}`,
  tag: `P-00${n}`,
  rank: n,
  score: Math.max(0, 100 - n * 10),
  incomplete: false,
  missing: [],
  contributions: [{ traitId: 1, weight: 3, score: Math.max(0, 100 - n * 10), value: 180 - n, optionLabel: null }],
  cutReasons: [],
  decision: null,
  ...over,
});

export const cutItem = (n, over = {}) => ({
  plantId: `cut-${n}`,
  tag: `C-00${n}`,
  rank: null,
  score: null,
  incomplete: false,
  missing: [],
  contributions: [],
  cutReasons: [{ traitId: 1, traitName: "Fruit weight", rule: "below_min", valueLabel: "30", limitLabel: "45" }],
  decision: null,
  ...over,
});

// `items` is the page; counts default from them unless given.
export const rankingResponse = (items, over = {}) => {
  const decided = (d) => items.filter((i) => i.decision?.decision === d).length;
  const plantCount = over.plantCount ?? items.length;
  const base = {
    populationId: 10,
    plantCount,
    rankedCount: items.filter((i) => i.rank != null).length,
    cutCount: items.filter((i) => i.rank == null).length,
    scoredTraitCount: 1,
    decisionCounts: {
      keep: decided("keep"),
      maybe: decided("maybe"),
      discard: decided("discard"),
      undecided: items.filter((i) => !i.decision).length,
      toReview: items.filter((i) => i.decision?.rankingChanged).length,
    },
    traits: [rankedTrait()],
    rankedPlantIds: items.filter((i) => i.rank != null).map((i) => i.plantId),
    ...over,
  };
  return { ...base, items: { items, totalCount: items.length, page: 1, pageSize: 25, ...(over.items ?? {}) } };
};
