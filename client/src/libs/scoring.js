// Helpers for the "Score plants" session. Pure; no network.

export const PLANT_PAGE_SIZE = 100; // the server's maximum page size
export const MAX_SESSION_PLANTS = 1000;

// The latest value a plant already has for a trait (from PlantDto.traits), or null.
export const latestFor = (plant, traitId) => (plant.traits ?? []).find((t) => t.traitId === traitId) ?? null;

export const withoutValue = (plants, traitId) => plants.filter((p) => !latestFor(p, traitId));

// Request filters for a scope: { kind: "all" | "line" | "population", id }.
export const scopeParams = (scope) => {
  if (scope.kind === "line") return { lineId: scope.id };
  if (scope.kind === "population") return { populationId: scope.id };
  return {};
};

// created: [{ plantId, id, text }]; skipped: plant ids; all: every plant of the session.
export const sessionCounts = (all, created, skippedIds) => {
  const scored = new Set(created.map((c) => c.plantId));
  const stillSkipped = all.filter((p) => !scored.has(p.plantId) && skippedIds.includes(p.plantId));
  return { total: all.length, scored: scored.size, saved: created.length, skipped: stillSkipped.length, stillSkipped };
};

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
