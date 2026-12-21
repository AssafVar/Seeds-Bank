import { MAX_SESSION_PLANTS, latestFor } from "./scoring";
import { displayName } from "./offlineBundles";

// A prepared population (a "bundle") as the data Score setup and ScoreSession use.
// Pure; no network, no storage.

// Plants in the shape ScoreSession uses: the bundle plants plus populationId.
export function toScoringPlants(bundle) {
  const populationId = bundle.populationId;
  return (bundle.data?.plants ?? []).map((p) => ({ ...p, populationId }));
}

// The lines Score setup works from when there is no overview: one pseudo line per
// line name. It lists every population the copies know of (the project's list saved
// with each copy, newest copy wins) plus the prepared ones; the others are simply
// not prepared. Copies saved before the list existed just show their own population.
export function linesFromCopies(entries) {
  const newestFirst = [...entries].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  const known = new Map();
  newestFirst.forEach((e) => {
    (e.summary?.populations ?? []).forEach((p) => !known.has(p.id) && known.set(p.id, p));
  });
  entries.forEach((e) => {
    const own = { id: e.populationId, label: e.summary?.populationLabel || known.get(e.populationId)?.label || e.summary?.populationName || String(e.populationId), name: displayName(e), lineName: e.summary?.lineName || "Prepared", plantCount: e.summary?.plantCount ?? 0 };
    known.set(e.populationId, { ...(known.get(e.populationId) ?? {}), ...own });
  });
  const byLine = new Map();
  [...known.values()].forEach((p) => {
    const name = p.lineName || "Prepared";
    if (!byLine.has(name)) byLine.set(name, []);
    byLine.get(name).push({ id: p.id, label: p.label || p.name || String(p.id), name: p.name || p.label || `Population ${p.id}`, plantCount: p.plantCount ?? 0 });
  });
  return [...byLine.entries()].map(([name, populations], i) => ({
    id: -(i + 1),
    name,
    plantCount: populations.reduce((n, p) => n + p.plantCount, 0),
    populations,
  }));
}

// Traits of every copy of a project, merged by id; the newest copy's trait wins.
export function traitsFromCopies(entries) {
  const sorted = [...entries].sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt));
  const seen = new Map();
  sorted.forEach((e) => (e.summary?.traits ?? []).forEach((t) => !seen.has(t.id) && seen.set(t.id, t)));
  return [...seen.values()].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0));
}

// Ids of plants that have a value for this trait waiting on the phone (queued, not yet sent).
export function plantsWithWaitingValue(items, projectId, traitId) {
  return new Set(items.filter((i) => i.kind === "observation" && i.projectId === projectId && i.payload?.traitId === traitId).map((i) => i.plantId));
}

// What ScoreSetup hands to the session when it starts from a copy.
//   -> { trait, plants, capped } or { error } when the copy has no such trait.
// "Only plants with no value yet" counts the newest value in the copy and values
// scored since that are still waiting to send.
export function sessionFromBundle({ bundle, traitId, onlyMissing, waitingItems = [], projectId }) {
  const trait = (bundle.data?.traits ?? []).find((t) => t.id === traitId);
  if (!trait) return { error: "missing-trait" };
  let plants = toScoringPlants(bundle);
  if (onlyMissing) {
    const waiting = plantsWithWaitingValue(waitingItems, projectId, traitId);
    plants = plants.filter((p) => !latestFor(p, traitId) && !waiting.has(p.plantId));
  }
  const capped = plants.length > MAX_SESSION_PLANTS && !onlyMissing;
  return { trait, plants: plants.slice(0, MAX_SESSION_PLANTS), capped };
}
