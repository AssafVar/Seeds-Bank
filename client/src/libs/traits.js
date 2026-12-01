// Trait helpers: type names, summaries, latest-value formatting, the per-project
// column choice and server error reading. Pure functions; no network.

// Wire type -> display. The server calls yes/no "boolean".
export const TRAIT_TYPES = [
  { id: "number", name: "Number", desc: "A measurement with a unit, like fruit weight in g." },
  { id: "scale", name: "Scale", desc: "Ordered, labelled levels, like vigour 1 to 5." },
  { id: "category", name: "Category", desc: "One of a set of options, like red, yellow or orange." },
  { id: "boolean", name: "Yes / No", desc: "Present or not, like fruit cracking." },
  { id: "text", name: "Short text", desc: "A few words, up to 500 characters." },
];

export const typeName = (type) => TRAIT_TYPES.find((t) => t.id === type)?.name ?? type;

export const DIRECTIONS = [
  { id: "higher", label: "Higher" },
  { id: "lower", label: "Lower" },
  { id: "none", label: "Not ranked" },
];

export const directionText = (t) => {
  if (!["number", "scale", "boolean"].includes(t.type)) return "";
  if (t.direction === "higher") return "Higher is better";
  if (t.direction === "lower") return "Lower is better";
  return "Not ranked";
};

const present = (v) => v !== null && v !== undefined && v !== "";

// One line about the trait's unit, range or levels.
export const traitDetails = (t) => {
  const options = [...(t.options ?? [])].sort((a, b) => a.position - b.position);
  switch (t.type) {
    case "number": {
      const range = present(t.min) || present(t.max) ? `${present(t.min) ? t.min : ""} to ${present(t.max) ? t.max : ""}` : "";
      return [t.unit ? `Unit ${t.unit}` : "No unit", range].filter(Boolean).join(" · ");
    }
    case "scale":
      return options.length ? `1 ${options[0].label} to ${options.length} ${options[options.length - 1].label}` : "No levels";
    case "category":
      return options.map((o) => o.label).join(", ") || "No options";
    case "boolean":
      return "Yes or No";
    default:
      return "Up to 500 characters";
  }
};

export const TEXT_LIMIT = 30;

// What a plant's latest value looks like in a column or card. `latest` is a
// LatestValueDto or undefined.
export const formatLatest = (trait, latest) => {
  if (!latest) return "";
  switch (trait.type) {
    case "number":
      return `${latest.value}${trait.unit ? ` ${trait.unit}` : ""}`;
    case "scale":
    case "category":
      return latest.optionLabel ?? "";
    case "boolean":
      return latest.value === true ? "Yes" : latest.value === false ? "No" : "";
    default: {
      const text = String(latest.value ?? "");
      return text.length > TEXT_LIMIT ? `${text.slice(0, TEXT_LIMIT - 1)}…` : text;
    }
  }
};

export const latestFor = (plant, traitId) => (plant.traits ?? []).find((v) => v.traitId === traitId);

// ---- Plant table columns: a per-project list of HIDDEN trait ids ----
// Hidden (not shown) is stored so a trait added later shows up by itself.
// Anything unreadable, or ids of traits that no longer exist, is ignored.
export const columnsStorageKey = (projectId) => `sb.plantColumns.${projectId}`;

export function readHiddenTraitIds(projectId) {
  try {
    const value = JSON.parse(localStorage.getItem(columnsStorageKey(projectId)));
    return Array.isArray(value) ? value.filter((v) => Number.isInteger(v)) : [];
  } catch (e) {
    return [];
  }
}

export function saveHiddenTraitIds(projectId, ids) {
  try {
    localStorage.setItem(columnsStorageKey(projectId), JSON.stringify(ids));
  } catch (e) {
    // not persisted; the choice still applies until the page reloads
  }
}

export const visibleTraits = (traits, hiddenIds) => traits.filter((t) => !t.archived && !hiddenIds.includes(t.id));

// ---- Errors ----
// Reads both server shapes: {message, field, code} and ASP.NET's
// ValidationProblemDetails ({title, errors: {Field: [messages]}}).
export const errorDetails = (err, fallback) => {
  const data = err?.response?.data;
  const status = err?.response?.status ?? null;
  const base = { status, message: fallback, field: null, code: null };
  if (!data || typeof data !== "object") return typeof data === "string" && data ? { ...base, message: data } : base;
  if (typeof data.message === "string" && data.message) {
    return { ...base, message: data.message, field: typeof data.field === "string" ? data.field : null, code: typeof data.code === "string" ? data.code : null };
  }
  if (data.errors && typeof data.errors === "object") {
    const [key, messages] = Object.entries(data.errors)[0] ?? [];
    const first = Array.isArray(messages) ? messages[0] : null;
    if (key) {
      const field = key.replace(/^\$\./, "").replace(/^([A-Z])/, (c) => c.toLowerCase()).split(/[.[]/)[0] || null;
      return { ...base, message: first || data.title || fallback, field, code: "invalid_input" };
    }
  }
  return { ...base, message: typeof data.title === "string" && data.title ? data.title : fallback };
};

// ---- Reordering ----
// Swaps `id` with its active neighbour. Returns [{ trait, displayOrder }] for
// the traits whose order changes (empty when it cannot move).
export function reorderPlan(activeTraits, id, dir) {
  const i = activeTraits.findIndex((t) => t.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= activeTraits.length) return [];
  const next = [...activeTraits];
  [next[i], next[j]] = [next[j], next[i]];
  const sorted = activeTraits.map((t) => t.displayOrder);
  const distinct = new Set(sorted).size === sorted.length;
  const targets = distinct ? [...sorted].sort((a, b) => a - b) : next.map((_, k) => (k + 1) * 10);
  return next.map((trait, k) => ({ trait, displayOrder: targets[k] })).filter(({ trait, displayOrder }) => trait.displayOrder !== displayOrder);
}

// PUT is a full replace, so a metadata change resends everything it keeps.
export const traitToUpdateBody = (t, overrides = {}) => ({
  name: t.name,
  unit: t.unit ?? null,
  min: t.min ?? null,
  max: t.max ?? null,
  direction: t.direction ?? null,
  displayOrder: t.displayOrder,
  archived: t.archived,
  ...overrides,
});
