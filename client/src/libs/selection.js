// Select page helpers: URL state, decision counts, empty-state reasons, the
// "why this score" rows, cut wording, the Suggest selection and the Undo plan.
// Pure functions; no network. The server stays the authority on every rule.
import { errorDetails } from "./traits";

export const DECISIONS = ["keep", "maybe", "discard"];
export const NOTE_MAX = 500;
export const PHONE_PAGE_SIZE = 25;
export const ROWS_PER_PAGE = [25, 50, 100, 200, 500];
export const DEFAULT_ROWS = 50;
export const SUGGEST_PAGE = 500;
export const MAX_TRAIT_COLUMNS = 6;

export const decisionLabel = (d) => ({ keep: "Keep", maybe: "Maybe", discard: "Discard" })[d] ?? "";

// ---- URL state: ?list=cut&show=keep&sort=tag (defaults are left out) ----
export const SHOW_VALUES = ["keep", "maybe", "discard", "undecided", "review"];

export function parseView(params) {
  const show = params.get("show");
  return {
    list: params.get("list") === "cut" ? "cut" : "ranked",
    show: SHOW_VALUES.includes(show) ? show : "any",
    sort: params.get("sort") === "tag" ? "tag" : "rank",
  };
}

// The search string for a view; defaults are omitted so URLs stay short.
export function viewSearch(view) {
  const p = new URLSearchParams();
  if (view.list === "cut") p.set("list", "cut");
  if (view.show && view.show !== "any") p.set("show", view.show);
  if (view.sort === "tag") p.set("sort", "tag");
  const s = p.toString();
  return s ? `?${s}` : "";
}

export const isIdParam = (value) => typeof value === "string" && /^[1-9]\d{0,8}$/.test(value);

// ---- counts and tiles ----
export const TILES = [
  { id: "any", label: "All" },
  { id: "keep", label: "Keep" },
  { id: "maybe", label: "Maybe" },
  { id: "discard", label: "Discard" },
  { id: "undecided", label: "Undecided" },
  { id: "review", label: "To review" },
];

export const decidedCount = (counts) => (counts?.keep ?? 0) + (counts?.maybe ?? 0) + (counts?.discard ?? 0);

export function tileCounts(ranking) {
  const c = ranking?.decisionCounts ?? {};
  const byId = { any: ranking?.plantCount ?? 0, keep: c.keep ?? 0, maybe: c.maybe ?? 0, discard: c.discard ?? 0, undecided: c.undecided ?? 0, review: c.toReview ?? 0 };
  return TILES.map((t) => ({ ...t, count: byId[t.id] }));
}

// The counts after one plant goes from `prev` to `next` (a decision or null).
// `hadFlag`: the plant was waiting for review before the change.
export function applyDecisionLocally(counts, prev, next, hadFlag = false) {
  const out = { ...counts };
  const bump = (decision, by) => {
    const key = decision ?? "undecided";
    out[key] = Math.max(0, (out[key] ?? 0) + by);
  };
  bump(prev ?? null, -1);
  bump(next ?? null, 1);
  if (hadFlag) out.toReview = Math.max(0, (out.toReview ?? 0) - 1);
  return out;
}

// Does the plant (with its current local decision) still match a "show" filter?
export function matchesFilter(item, show) {
  const d = item.decision;
  switch (show) {
    case "keep":
    case "maybe":
    case "discard":
      return d?.decision === show;
    case "undecided":
      return !d;
    case "review":
      return Boolean(d?.rankingChanged);
    default:
      return true;
  }
}

// ---- the ranking's traits ----
const NOT_TAKING_PART = ["no_direction", "no_desired_value", "same_for_all", "no_values"];

const noticeLine = (t) => {
  switch (t.state) {
    case "no_direction":
      return `${t.name}: no direction set. Pick which way is better in Targets.`;
    case "no_desired_value":
      return `${t.name}: no wanted value set. Pick one in Targets.`;
    case "same_for_all":
      return `${t.name}: every plant has the same value, so it cannot tell them apart.`;
    default:
      return `${t.name}: no plant has a value yet. Score plants to add some.`;
  }
};

// { count, lines: [{ traitId, state, text }], hasNoValues } for traits that do not take part.
export function traitNotice(traits = []) {
  const lines = traits.filter((t) => NOT_TAKING_PART.includes(t.state)).map((t) => ({ traitId: t.traitId, state: t.state, text: noticeLine(t) }));
  return { count: lines.length, lines, hasNoValues: lines.some((l) => l.state === "no_values") };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "Ranking uses 2 traits and cuts on 1." `cuts` is the Traits tab's own count
// (cuttingCount of the project's traits), so both screens agree. Without it
// (traits not loaded) only cut_only traits are counted.
export function rankingUses(ranking, cuts) {
  const scored = ranking?.scoredTraitCount ?? 0;
  if (scored === 0) return "";
  if (cuts === undefined || cuts === null) cuts = (ranking.traits ?? []).filter((t) => t.state === "cut_only").length;
  return `Ranking uses ${plural(scored, "trait", "traits")}${cuts > 0 ? ` and cuts on ${cuts}` : ""}.`;
}

// No trait scores any plant: the page lists plants in tag order, no ranks or scores.
export const isManualMode = (ranking) => (ranking?.scoredTraitCount ?? 0) === 0;

// The scored traits, heaviest first (ties keep the server's order).
export const scoredTraits = (ranking) =>
  (ranking?.traits ?? [])
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => t.state === "scored")
    .sort((a, b) => b.t.weight - a.t.weight || a.i - b.i)
    .map(({ t }) => t);

// Which empty panel explains the page, or null. Order: 4, 5, 1, 2, 3 of the spec.
export function emptyReason(ranking) {
  if (!ranking) return null;
  if (ranking.plantCount === 0) return "no-plants";
  if (ranking.rankedCount === 0 && ranking.cutCount === ranking.plantCount) return "all-cut";
  if (!isManualMode(ranking)) return null;
  const counting = (ranking.traits ?? []).filter((t) => t.state !== "cut_only");
  if (counting.length === 0) return "no-targets";
  if (counting.some((t) => t.state === "no_values")) return "no-measurements";
  return "cannot-tell";
}

// ---- text ----
export const roundScore = (score) => (score === null || score === undefined ? null : Math.round(score));

export function decisionDate(decidedAt) {
  const d = new Date(decidedAt);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

export function missingText(missing = []) {
  if (missing.length === 0) return "";
  const names = missing.map((m) => m.name);
  return names.length > 2 ? `missing: ${names.slice(0, 2).join(", ")} +${names.length - 2}` : `missing: ${names.join(", ")}`;
}

export function cutReasonText(reason) {
  const { traitName: name, valueLabel: value, limitLabel: limit } = reason;
  switch (reason.rule) {
    case "below_min":
      return `${name} is too low: ${value} (limit ${limit})`;
    case "above_max":
      return `${name} is too high: ${value} (limit ${limit})`;
    case "worse_than_level":
      return `${name} is worse than your limit: ${value} (limit ${limit})`;
    case "not_required":
      return `${name} is not the wanted value: ${value} (wanted ${limit})`;
    default:
      return `${name}: ${value} (${limit})`;
  }
}

// The "why this score" rows: one per scored trait, heaviest first.
// `units` maps trait id to its unit. A plant with no value for a trait gets score null.
export function whyRows(item, ranking, units = {}) {
  return scoredTraits(ranking).map((t) => {
    const c = (item.contributions ?? []).find((x) => x.traitId === t.traitId);
    if (!c) return { traitId: t.traitId, name: t.name, weight: t.weight, score: null, valueText: "" };
    let valueText = c.optionLabel ?? "";
    if (!valueText) {
      if (c.value === true) valueText = "Yes";
      else if (c.value === false) valueText = "No";
      else if (c.value !== null && c.value !== undefined) valueText = `${c.value}${units[t.traitId] ? ` ${units[t.traitId]}` : ""}`;
    }
    return { traitId: t.traitId, name: t.name, weight: t.weight, score: roundScore(c.score), valueText };
  });
}

// ---- Suggest the best plants ----
export function parseSuggestNumber(raw, mode, rankedCount) {
  const text = String(raw ?? "").trim();
  const max = mode === "percent" ? 100 : rankedCount;
  const error = mode === "percent" ? "Pick a percent from 1 to 100." : `Pick a number from 1 to ${rankedCount}.`;
  if (!/^\d{1,9}$/.test(text)) return { value: null, error };
  const value = Number(text);
  return value < 1 || value > max ? { value: null, error } : { value, error: "" };
}

export const suggestSize = (mode, value, rankedCount) =>
  mode === "percent" ? Math.min(rankedCount, Math.max(1, Math.ceil((rankedCount * value) / 100))) : Math.min(rankedCount, value);

// `ranked`: ranked plants in rank order. Only ranks 1..N are considered. A plant
// that is already Keep never needs a change, so it is always listed as skipped.
export function suggestSelection(ranked, { mode, value, includeDecided }) {
  const n = suggestSize(mode, value, ranked.length);
  const top = ranked.slice(0, n);
  const included = [];
  const skipped = [];
  for (const item of top) {
    const current = item.decision?.decision ?? null;
    if (current === "keep" || (current && !includeDecided)) skipped.push(item);
    else included.push(item);
  }
  const changing = included.filter((i) => i.decision).length;
  const decidedSkipped = skipped.filter((i) => !includeDecided).length;
  return { n, included, skipped, changing, decidedSkipped };
}

// ---- bulk and Undo ----
// `changes`: [{ plantId, prev }] with prev a decision or null. Existing notes
// stay on the server (a bulk call never touches notes); a null clears the row.
export const bulkUndoItems = (changes) => changes.map((c) => ({ plantId: c.plantId, decision: c.prev ?? null }));

export const bulkItems = (plantIds, decision) => plantIds.map((plantId) => ({ plantId, decision }));

// ---- save errors ----
// { kind, message, refresh }. kind: network | rate | not-found | forbidden | note.
export function describeSaveError(err, { decision, tag, action = "save" } = {}) {
  const d = errorDetails(err, "");
  if (d.status === 429) return { kind: "rate", message: "Too many changes at once. Wait a few seconds, then tap Retry.", refresh: false };
  if (d.status === 404 || (d.status === 409 && d.code === "plant_not_in_population"))
    return { kind: "not-found", message: "That plant is no longer in this population. The list was refreshed.", refresh: true };
  if (d.status === 403) return { kind: "forbidden", message: "You do not have permission to change selections in this project.", refresh: false };
  if (d.status === 400 && d.field && /note/i.test(d.field)) return { kind: "note", message: "Notes can be up to 500 characters.", refresh: false };
  const what = action === "review" ? `Could not mark ${tag} as reviewed.` : action === "clear" ? `Could not clear the decision for ${tag}.` : action === "note" ? `Could not save the note for ${tag}.` : `Could not save ${decisionLabel(decision)} for ${tag}.`;
  return { kind: "network", message: `${what} Check your connection and try again.`, refresh: false };
}

// Bulk / Suggest failures: nothing was changed.
export function describeBulkError(err) {
  const d = errorDetails(err, "");
  if (d.status === 429) return "Too many requests. Wait a moment and try again. Nothing was changed.";
  if (d.status === 404 || d.status === 409) return "A plant in the list is no longer in this population. Nothing was changed. Close this window and try again.";
  if (d.status === 403) return "You do not have permission to change selections in this project. Nothing was changed.";
  return "Nothing was changed. Check your connection and try again.";
}

// Loading the ranking: { kind, message }.
export function describeLoadError(err) {
  const status = err?.response?.status;
  if (status === 429) return { kind: "rate", message: "You are going a bit fast. Wait a moment, then try again." };
  if (status === 404) return { kind: "not-found", message: "This population was not found in this project." };
  if (status === 403) return { kind: "forbidden", message: "You do not have permission to change selections in this project." };
  return { kind: "failed", message: "Could not load the ranking. Check your connection and try again." };
}

// "{population} · {line} · {season} {year}"; parts that are missing, or already in the name, are left out.
export function populationLabel(population, line) {
  const name = population?.name ?? "";
  const when = [population?.season, population?.year].filter(Boolean).join(" ");
  return [name, line?.name, when && !name.includes(when) ? when : ""].filter(Boolean).join(" · ");
}

// Populations that have plants, grouped by line, for the "Pick a population" menu.
// Returns [{ lineId, lineName, items: [{ id, name, plantCount }] }].
export function plantedPopulations(lines = []) {
  return lines
    .map((line) => ({
      lineId: line.id,
      lineName: line.name,
      items: (line.populations ?? []).filter((p) => (p.plantCount ?? 0) > 0).map((p) => ({ id: p.id, name: p.name, plantCount: p.plantCount })),
    }))
    .filter((g) => g.items.length > 0);
}

export const selectPath = (projectId, populationId) =>
  `/app/projects/${encodeURIComponent(projectId)}/populations/${encodeURIComponent(populationId)}/select`;
