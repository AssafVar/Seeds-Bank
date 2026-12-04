import {
  applyDecisionLocally, bulkUndoItems, cutReasonText, decisionDate, decidedCount, describeBulkError, describeLoadError,
  describeSaveError, emptyReason, isManualMode, matchesFilter, missingText, parseSuggestNumber, parseView, populationLabel,
  rankingUses, scoredTraits, suggestSelection, suggestSize, tileCounts, traitNotice, viewSearch, whyRows,
} from "./selection";

const err = (status, data) => ({ response: { status, data } });
const tr = (over) => ({ traitId: 1, name: "Fruit weight", type: "number", weight: 3, direction: "higher", desiredLabel: null, state: "scored", ...over });
const ranking = (over = {}) => ({ plantCount: 10, rankedCount: 10, cutCount: 0, scoredTraitCount: 1, decisionCounts: { keep: 2, maybe: 1, discard: 1, undecided: 6, toReview: 1 }, traits: [tr()], ...over });

describe("view state", () => {
  it("reads list, show and sort, with unknown values falling back", () => {
    expect(parseView(new URLSearchParams("list=cut&show=review&sort=tag"))).toEqual({ list: "cut", show: "review", sort: "tag" });
    expect(parseView(new URLSearchParams("list=x&show=all&sort=score"))).toEqual({ list: "ranked", show: "any", sort: "rank" });
  });
  it("writes only what differs from the defaults", () => {
    expect(viewSearch({ list: "ranked", show: "any", sort: "rank" })).toBe("");
    expect(viewSearch({ list: "cut", show: "keep", sort: "tag" })).toBe("?list=cut&show=keep&sort=tag");
  });
});

describe("counts", () => {
  it("builds the six tiles from the population-wide counts", () => {
    expect(tileCounts(ranking()).map((t) => [t.id, t.count])).toEqual([["any", 10], ["keep", 2], ["maybe", 1], ["discard", 1], ["undecided", 6], ["review", 1]]);
    expect(decidedCount(ranking().decisionCounts)).toBe(4);
  });
  it("moves a plant from undecided to a decision", () => {
    expect(applyDecisionLocally(ranking().decisionCounts, null, "keep")).toMatchObject({ keep: 3, undecided: 5, toReview: 1 });
  });
  it("moves a decision to another and takes the review flag off", () => {
    expect(applyDecisionLocally(ranking().decisionCounts, "maybe", "discard", true)).toMatchObject({ maybe: 0, discard: 2, toReview: 0 });
  });
  it("clearing returns the plant to undecided", () => {
    expect(applyDecisionLocally(ranking().decisionCounts, "keep", null, false)).toMatchObject({ keep: 1, undecided: 7 });
  });
  it("marking as reviewed only lowers to review", () => {
    expect(applyDecisionLocally(ranking().decisionCounts, "keep", "keep", true)).toMatchObject({ keep: 2, undecided: 6, toReview: 0 });
  });
  it("never goes below zero", () => {
    expect(applyDecisionLocally({ keep: 0, undecided: 0, toReview: 0 }, "keep", null, true)).toMatchObject({ keep: 0, toReview: 0, undecided: 1 });
  });
  it("tells which plants match a filter", () => {
    const decided = { decision: { decision: "keep", rankingChanged: true } };
    expect(matchesFilter(decided, "keep")).toBe(true);
    expect(matchesFilter(decided, "maybe")).toBe(false);
    expect(matchesFilter(decided, "review")).toBe(true);
    expect(matchesFilter({ decision: null }, "undecided")).toBe(true);
    expect(matchesFilter(decided, "undecided")).toBe(false);
    expect(matchesFilter(decided, "any")).toBe(true);
  });
});

describe("traits and empty states", () => {
  it("explains the traits that do not take part", () => {
    const n = traitNotice([
      tr({ state: "scored" }), tr({ traitId: 2, name: "Shape", state: "no_desired_value" }), tr({ traitId: 3, name: "Vigour", state: "no_direction" }),
      tr({ traitId: 4, name: "Blight", state: "same_for_all" }), tr({ traitId: 5, name: "Days", state: "no_values" }), tr({ traitId: 6, state: "cut_only" }),
    ]);
    expect(n.count).toBe(4);
    expect(n.hasNoValues).toBe(true);
    expect(n.lines.map((l) => l.text)).toEqual([
      "Shape: no wanted value set. Pick one in Targets.",
      "Vigour: no direction set. Pick which way is better in Targets.",
      "Blight: every plant has the same value, so it cannot tell them apart.",
      "Days: no plant has a value yet. Score plants to add some.",
    ]);
    expect(traitNotice([tr()]).count).toBe(0);
  });
  it("words the ranking summary", () => {
    expect(rankingUses(ranking({ scoredTraitCount: 2 }))).toBe("Ranking uses 2 traits.");
    expect(rankingUses(ranking({ scoredTraitCount: 1, traits: [tr(), tr({ traitId: 2, state: "cut_only" })] }))).toBe("Ranking uses 1 trait and cuts on 1.");
    expect(rankingUses(ranking({ scoredTraitCount: 0 }))).toBe("");
    // the Traits tab's own count wins when given
    expect(rankingUses(ranking({ scoredTraitCount: 2 }), 2)).toBe("Ranking uses 2 traits and cuts on 2.");
    expect(rankingUses(ranking({ scoredTraitCount: 2, traits: [tr({ state: "cut_only" })] }), 0)).toBe("Ranking uses 2 traits.");
  });
  it("sorts scored traits heaviest first", () => {
    const r = ranking({ traits: [tr({ traitId: 1, weight: 1 }), tr({ traitId: 2, weight: 5 }), tr({ traitId: 3, state: "same_for_all" })] });
    expect(scoredTraits(r).map((t) => t.traitId)).toEqual([2, 1]);
  });
  it("picks the empty reason in the spec's order", () => {
    expect(emptyReason(ranking({ plantCount: 0, rankedCount: 0 }))).toBe("no-plants");
    expect(emptyReason(ranking({ rankedCount: 0, cutCount: 10, scoredTraitCount: 0, traits: [] }))).toBe("all-cut");
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [] }))).toBe("no-targets");
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [tr({ state: "cut_only" })] }))).toBe("no-targets");
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [tr({ state: "no_values" })] }))).toBe("no-measurements");
    // any counting trait still waiting for values wins over the other "cannot tell" causes
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [tr({ state: "no_values" }), tr({ traitId: 2, state: "same_for_all" })] }))).toBe("no-measurements");
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [tr({ state: "no_direction" }), tr({ traitId: 2, state: "no_values" })] }))).toBe("no-measurements");
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [tr({ state: "same_for_all" }), tr({ traitId: 2, state: "no_direction" })] }))).toBe("cannot-tell");
    expect(emptyReason(ranking({ scoredTraitCount: 0, traits: [tr({ state: "no_direction" })] }))).toBe("cannot-tell");
    expect(emptyReason(ranking())).toBeNull();
    expect(isManualMode(ranking({ scoredTraitCount: 0 }))).toBe(true);
  });
});

describe("wording", () => {
  it("writes each cut rule in plain words", () => {
    const r = (rule) => cutReasonText({ traitName: "Fruit weight", rule, valueLabel: "30", limitLabel: "45" });
    expect(r("below_min")).toBe("Fruit weight is too low: 30 (limit 45)");
    expect(r("above_max")).toBe("Fruit weight is too high: 30 (limit 45)");
    expect(r("worse_than_level")).toBe("Fruit weight is worse than your limit: 30 (limit 45)");
    expect(r("not_required")).toBe("Fruit weight is not the wanted value: 30 (wanted 45)");
    expect(cutReasonText({ traitName: "Blight", rule: "not_required", valueLabel: "no", limitLabel: "yes" })).toBe("Blight is not the wanted value: no (wanted yes)");
  });
  it("shortens the missing list after two names", () => {
    const m = (...names) => names.map((name, i) => ({ traitId: i, name }));
    expect(missingText([])).toBe("");
    expect(missingText(m("A"))).toBe("missing: A");
    expect(missingText(m("A", "B"))).toBe("missing: A, B");
    expect(missingText(m("A", "B", "C", "D"))).toBe("missing: A, B +2");
  });
  it("formats a decision date and a population line", () => {
    expect(decisionDate("2026-11-20T10:00:00Z")).toBe("20 Nov 2026");
    expect(decisionDate("bad")).toBe("");
    expect(populationLabel({ name: "Spring 2026 · North", season: "Spring", year: 2026 }, { name: "Roma-A" })).toBe("Spring 2026 · North · Roma-A");
    expect(populationLabel({ name: "F3 plot", season: "Spring", year: 2026 }, { name: "Roma-A" })).toBe("F3 plot · Roma-A · Spring 2026");
    expect(populationLabel({ name: "F3 plot" }, null)).toBe("F3 plot");
  });
});

describe("whyRows", () => {
  const r = ranking({ traits: [tr({ traitId: 1, name: "Fruit weight", weight: 2 }), tr({ traitId: 2, name: "Vigour", type: "scale", weight: 5 }), tr({ traitId: 3, name: "Blight", type: "boolean", weight: 1 }), tr({ traitId: 4, name: "Shape", state: "same_for_all" })] });
  it("lists scored traits heaviest first with values, units and rounded scores", () => {
    const item = { contributions: [{ traitId: 1, weight: 2, score: 81.6, value: 182.5, optionLabel: null }, { traitId: 2, weight: 5, score: 50, value: null, optionLabel: "Strong" }, { traitId: 3, weight: 1, score: 100, value: true, optionLabel: null }] };
    expect(whyRows(item, r, { 1: "g" })).toEqual([
      { traitId: 2, name: "Vigour", weight: 5, score: 50, valueText: "Strong" },
      { traitId: 1, name: "Fruit weight", weight: 2, score: 82, valueText: "182.5 g" },
      { traitId: 3, name: "Blight", weight: 1, score: 100, valueText: "Yes" },
    ]);
  });
  it("marks a trait the plant has no value for", () => {
    const rows = whyRows({ contributions: [] }, r);
    expect(rows.every((x) => x.score === null && x.valueText === "")).toBe(true);
    expect(rows).toHaveLength(3);
  });
});

describe("Suggest", () => {
  const plant = (n, decision = null) => ({ plantId: `p${n}`, tag: `P-${n}`, rank: n, decision: decision ? { decision } : null });
  const ranked = [plant(1), plant(2, "maybe"), plant(3), plant(4, "keep"), plant(5), plant(6, "discard"), plant(7), plant(8)];

  it("sizes by count or percent, at least one plant", () => {
    expect(suggestSize("count", 3, 8)).toBe(3);
    expect(suggestSize("count", 50, 8)).toBe(8);
    expect(suggestSize("percent", 10, 8)).toBe(1);
    expect(suggestSize("percent", 50, 8)).toBe(4);
    expect(suggestSize("percent", 100, 8)).toBe(8);
  });
  it("only considers ranks 1 to N and skips decided plants, never reaching further", () => {
    const s = suggestSelection(ranked, { mode: "count", value: 5, includeDecided: false });
    expect(s.n).toBe(5);
    expect(s.included.map((i) => i.plantId)).toEqual(["p1", "p3", "p5"]);
    expect(s.skipped.map((i) => i.plantId)).toEqual(["p2", "p4"]);
    expect(s.decidedSkipped).toBe(2);
  });
  it("includes decided plants when asked, except those already Keep", () => {
    const s = suggestSelection(ranked, { mode: "count", value: 6, includeDecided: true });
    expect(s.included.map((i) => i.plantId)).toEqual(["p1", "p2", "p3", "p5", "p6"]);
    expect(s.skipped.map((i) => i.plantId)).toEqual(["p4"]);
    expect(s.changing).toBe(2);
    expect(s.decidedSkipped).toBe(0);
  });
  it("uses the percent of ranked plants", () => {
    const s = suggestSelection(ranked, { mode: "percent", value: 25, includeDecided: false });
    expect(s.n).toBe(2);
    expect(s.included.map((i) => i.plantId)).toEqual(["p1"]);
  });
  it("checks the typed number", () => {
    expect(parseSuggestNumber("10", "count", 52)).toEqual({ value: 10, error: "" });
    expect(parseSuggestNumber("0", "count", 52).error).toBe("Pick a number from 1 to 52.");
    expect(parseSuggestNumber("53", "count", 52).error).toBe("Pick a number from 1 to 52.");
    expect(parseSuggestNumber("2.5", "count", 52).error).not.toBe("");
    expect(parseSuggestNumber("101", "percent", 52).error).toBe("Pick a percent from 1 to 100.");
    expect(parseSuggestNumber("", "percent", 52).value).toBeNull();
  });
});

describe("Undo plan", () => {
  it("clears plants that had no decision and restores the others", () => {
    expect(bulkUndoItems([{ plantId: "a", prev: null }, { plantId: "b", prev: "maybe" }])).toEqual([
      { plantId: "a", decision: null },
      { plantId: "b", decision: "maybe" },
    ]);
  });
});

describe("error wording", () => {
  const info = { decision: "keep", tag: "H12" };
  it("reads each answer", () => {
    expect(describeSaveError(err(500), info)).toMatchObject({ kind: "network", message: "Could not save Keep for H12. Check your connection and try again." });
    expect(describeSaveError(err(429), info)).toMatchObject({ kind: "rate", message: "Too many changes at once. Wait a few seconds, then tap Retry." });
    expect(describeSaveError(err(404), info)).toMatchObject({ kind: "not-found", refresh: true });
    expect(describeSaveError(err(409, { code: "plant_not_in_population", message: "x" }), info)).toMatchObject({ kind: "not-found", refresh: true });
    expect(describeSaveError(err(403), info).message).toBe("You do not have permission to change selections in this project.");
    expect(describeSaveError(err(400, { errors: { Note: ["too long"] } }), info)).toMatchObject({ kind: "note", message: "Notes can be up to 500 characters." });
    expect(describeSaveError(err(500), { tag: "H12", action: "review" }).message).toBe("Could not mark H12 as reviewed. Check your connection and try again.");
  });
  it("words bulk and load failures", () => {
    expect(describeBulkError(err(429))).toMatch(/Nothing was changed/);
    expect(describeBulkError(err(409, { code: "plant_not_in_population" }))).toMatch(/no longer in this population/);
    expect(describeBulkError(err(500))).toBe("Nothing was changed. Check your connection and try again.");
    expect(describeLoadError(err(404)).kind).toBe("not-found");
    expect(describeLoadError(err(429)).kind).toBe("rate");
    expect(describeLoadError(err(500)).kind).toBe("failed");
  });
});
