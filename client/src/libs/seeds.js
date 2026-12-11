// Seeds helpers: Mark selfed, the Inventory list, the seed strip, lot forms and
// server error reading. Pure functions; no network. The server stays the
// authority on every rule.
import { errorDetails } from "./traits";

export const SELF_BATCH_MAX = 1000;
export const CROSS_BATCH_MAX = 1000;
export const CROSS_REVERSE_MAX = 500;
export const COUNT_MAX = 100000;
export const STORAGE_MAX = 100;
export const NOTE_MAX = 500;
export const KEPT_PAGE = 500;
export const INVENTORY_ROWS = [25, 50, 100];
export const STRIP_MAX = 500;

export const STATUS_CHIPS = [
  { id: "all", label: "All" },
  { id: "hasSeed", label: "Has seed" },
  { id: "countLater", label: "Count needed" },
  { id: "notHarvested", label: "Not harvested" },
  { id: "empty", label: "Used up" },
];
export const SORT_OPTIONS = [
  { id: "harvest", label: "Harvest date" },
  { id: "remaining", label: "Most seed left" },
  { id: "parent", label: "Parent plant" },
  { id: "created", label: "Newest first" },
];

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const plantsLabel = (n) => plural(n, "plant", "plants");
export const lotsLabel = (n) => plural(n, "lot", "lots");
export const seedsLabel = (n) => plural(n, "seed", "seeds");

// ---- dates (yyyy-mm-dd strings, local) ----
const pad = (n) => String(n).padStart(2, "0");
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localToday = () => isoDate(new Date());
export const addDays = (iso, n) => {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDate(new Date(y, m - 1, d + n));
};
export const isIsoDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime());
// "3 Dec" from a yyyy-mm-dd string, read without a time zone shift.
export function shortDate(iso) {
  if (!isIsoDate(iso)) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// ---- status ----
const STATUS_META = {
  notHarvested: { label: "Not harvested", icon: "event" },
  countLater: { label: "Count needed", icon: "count" },
  hasSeed: { label: "Has seed", icon: "seed" },
  empty: { label: "Used up", icon: "done" },
};
export const seedStatusMeta = (status) => STATUS_META[status] ?? STATUS_META.notHarvested;

// "RA-F1-004" or "RA-F1-004 × BG-F1-002"; a removed parent is marked.
const tagOf = (p) => (p ? `${p.tag}${p.removed ? " (removed)" : ""}` : "");
export function parentLabel(row) {
  const mother = tagOf(row.mother);
  if (row.isSelf || !row.father) return mother;
  return `${mother} × ${tagOf(row.father)}`;
}

// ---- Mark selfed ----
export const selfedChipText = (item) => {
  if (!item || !(item.selfedCount > 0)) return "Not selfed yet";
  if (!(item.lotCount > 0)) return "Selfed · seed not recorded yet";
  const lots = lotsLabel(item.lotCount);
  return item.seedCount > 0 ? `Selfed · ${lots} · ${seedsLabel(item.seedCount)}` : `Selfed · ${lots} · not counted yet`;
};

// Ids of the rows that were never selfed, in list order.
export const notSelfedIds = (items = []) => items.filter((i) => !(i.selfedCount > 0)).map((i) => i.plantId);

// The tag line of the "already selfed" warnings: "A, B, C" plus "and N more".
export function tagList(tags, cap = 3) {
  const shown = tags.slice(0, cap).join(", ");
  const more = tags.length - cap;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

// ---- Mark crossed ----
export const crossedChipText = (item) => {
  const n = item?.crossedAsMotherCount ?? 0;
  return n > 0 ? `Crossed · ${n === 1 ? "1 time" : `${n} times`}` : "Not crossed yet";
};
export const fatherUseText = (n) => `Father in ${n === 1 ? "1 cross" : `${n} crosses`}`;
export const crossesLabel = (n) => plural(n, "cross", "crosses");

// "New line, F1" or "F4 in Roma Amber" from a SeedPlacementDto; "" without one.
export function becomesText(p) {
  if (!p) return "";
  const label = p.label || `${p.kind ?? ""}${p.generation ?? ""}`;
  return p.startsNewLine ? `New line, ${label}` : p.lineName ? `${label} in ${p.lineName}` : label;
}

// Identical placements of a cross-preview collapse into one group, forward before
// reverse, in order of first appearance: [{ key, text, direction, count }].
export function groupBecomes(items = []) {
  const groups = new Map();
  for (const it of items) {
    const b = it?.becomes;
    if (!b) continue;
    const direction = it.direction === "reverse" ? "reverse" : "forward";
    // A new line has its own name for every pair, so the name is not part of the key.
    const key = `${direction}|${b.startsNewLine}|${b.startsNewLine ? "" : b.lineName}|${b.kind}|${b.generation}|${b.label}`;
    const g = groups.get(key) ?? { key, text: becomesText(b), direction, count: 0, newLine: Boolean(b.startsNewLine) };
    g.count += 1;
    groups.set(key, g);
  }
  const all = [...groups.values()].map(({ newLine, ...g }) => (newLine && g.count > 1 ? { ...g, text: g.text.replace(/^New line,/, "New lines,") } : g));
  return [...all.filter((g) => g.direction === "forward"), ...all.filter((g) => g.direction === "reverse")];
}

export const tagOrder = (a, b) => a.tag.localeCompare(b.tag, undefined, { numeric: true });

// ---- the seed strip ----
// `items`: the hasSeed rows (up to 500); `totalCount`: the server's total.
export function groupSeedStrip(items = [], totalCount = items.length) {
  const groups = new Map();
  let cannot = null;
  let left = 0;
  for (const row of items) {
    const n = row.remaining > 0 ? row.remaining : 0;
    left += n;
    const label = row.becomes?.label ?? null;
    if (label === null) {
      cannot = cannot ?? { seeds: 0, lots: 0 };
      cannot.seeds += n;
      cannot.lots += 1;
    } else {
      const g = groups.get(label) ?? { label, seeds: 0, lots: 0 };
      g.seeds += n;
      g.lots += 1;
      groups.set(label, g);
    }
  }
  return {
    totalLeft: left,
    groups: [...groups.values()].sort((a, b) => b.seeds - a.seeds || a.label.localeCompare(b.label)),
    cannotSow: cannot,
    partial: totalCount > items.length,
  };
}

// ---- Inventory URL state ----
const STATUS_IDS = STATUS_CHIPS.map((s) => s.id);
const SORT_IDS = SORT_OPTIONS.map((s) => s.id);
export function parseInventoryParams(params) {
  const page = Number(params.get("page"));
  return {
    status: STATUS_IDS.includes(params.get("status")) ? params.get("status") : "all",
    q: (params.get("q") ?? "").slice(0, 100),
    sort: SORT_IDS.includes(params.get("sort")) ? params.get("sort") : "harvest",
    page: Number.isInteger(page) && page >= 1 && page <= 1000000 ? page : 1,
    plantId: (params.get("plantId") ?? "").slice(0, 255),
  };
}
export function inventorySearch(v) {
  const p = new URLSearchParams();
  if (v.status && v.status !== "all") p.set("status", v.status);
  if (v.q) p.set("q", v.q);
  if (v.sort && v.sort !== "harvest") p.set("sort", v.sort);
  if (v.page > 1) p.set("page", String(v.page));
  if (v.plantId) p.set("plantId", v.plantId);
  const s = p.toString();
  return s ? `?${s}` : "";
}

// ---- lot form ----
// Returns { errors: { seedCount?, harvestedOn? }, count } where count is a number or null.
export function validateLotForm({ count, date, sown = 0, pollinatedOn, today }) {
  const errors = {};
  const text = String(count ?? "").trim();
  let value = null;
  if (text !== "") {
    if (!/^\d{1,6}$/.test(text) || Number(text) > COUNT_MAX) errors.seedCount = "A seed count is a whole number from 0 to 100,000.";
    else {
      value = Number(text);
      if (value < sown) errors.seedCount = `${seedsLabel(sown)} ${sown === 1 ? "is" : "are"} already sown, so the count cannot be lower.`;
    }
  } else if (sown > 0) {
    errors.seedCount = `${seedsLabel(sown)} ${sown === 1 ? "is" : "are"} already sown, so the count cannot be lower.`;
  }
  if (!isIsoDate(date) || date > today) errors.harvestedOn = "Pick a harvest date that is not in the future.";
  else if (pollinatedOn && date < pollinatedOn) errors.harvestedOn = "The harvest cannot be before the pollination.";
  return { errors, count: value };
}

// ---- server errors ----
const KNOWN_FIELDS = [
  "seedCount", "harvestedOn", "storage", "note", "pollinatedOn", "plantIds", "version", "q",
  "lotId", "pollinationId", "quantity", "items", "season", "year", "sownOn", "fieldId", "newLineName",
];
const lowerFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);
// "$.seedCount", "Request.SeedCount", "SeedCount", "PlantIds[0]" -> "seedCount", "seedCount", "seedCount", "plantIds".
export const normalizeFieldKey = (key) => (typeof key === "string" ? lowerFirst((key.split(".").pop() ?? "").replace(/\[\d*\]$/, "")) : "");

// "items[2].seedCount" -> 2; a key without an item index -> null.
export const fieldIndex = (key) => {
  const m = typeof key === "string" ? key.match(/\[(\d+)\]/) : null;
  return m ? Number(m[1]) : null;
};

// [{ field, index, message }] for the known form fields of a 400 / 409 / 404, in server order.
function fieldHits(err) {
  const data = err?.response?.data;
  const hits = [];
  if (data && typeof data === "object") {
    if (data.errors && typeof data.errors === "object") {
      for (const [key, messages] of Object.entries(data.errors)) {
        const field = normalizeFieldKey(key);
        const first = Array.isArray(messages) ? messages.find((m) => typeof m === "string") : null;
        if (KNOWN_FIELDS.includes(field) && first) hits.push({ field, index: fieldIndex(key), message: first });
      }
    } else if (typeof data.message === "string" && typeof data.field === "string") {
      const field = normalizeFieldKey(data.field);
      if (KNOWN_FIELDS.includes(field)) hits.push({ field, index: fieldIndex(data.field), message: data.message });
    }
  }
  return hits;
}

// { field: first message } for the known form fields of a 400.
export function normalizeFieldErrors(err) {
  const out = {};
  for (const h of fieldHits(err)) if (!out[h.field]) out[h.field] = h.message;
  return out;
}

const GENERIC = {
  network: "Could not save. Check your connection and try again. Nothing was saved.",
  rate: "Too many requests. Wait a few seconds, then try again. Nothing was saved.",
  forbidden: "You do not have permission to change this project.",
  notFound: "That was not found. It may have been removed.",
};

// { kind, status, code, field, index, message, plantIds }. `index` is the item a field
// key like "items[2].seedCount" names (null when none). kind: validation | conflict |
// rate | forbidden | not-found | network. Never returns the raw server object, and
// the message is only a server message for the codes that echo counts.
export function describeSeedError(err) {
  const d = errorDetails(err, "");
  const data = err?.response?.data;
  const status = d.status;
  const hit = fieldHits(err)[0];
  const base = { status, code: d.code, field: null, index: hit?.index ?? fieldIndex(data?.field), plantIds: [], message: GENERIC.network };
  if (status === 429) return { ...base, kind: "rate", message: GENERIC.rate };
  if (status === 403) return { ...base, kind: "forbidden", message: GENERIC.forbidden };
  if (status === 404) return { ...base, kind: "not-found", message: GENERIC.notFound };
  if (status === 400 || status === 409) {
    const { field, message: fieldMessage } = hit ?? {};
    const plantIds = Array.isArray(data?.plantIds) ? data.plantIds.filter((x) => typeof x === "string") : [];
    const title = typeof data?.title === "string" && data.title ? data.title : "";
    const message = fieldMessage || d.message || title || GENERIC.network;
    return {
      ...base,
      kind: status === 409 ? "conflict" : "validation",
      code: d.code ?? (data?.errors ? "invalid_input" : null),
      field: field ?? (d.field ? normalizeFieldKey(d.field) : null),
      plantIds,
      message,
    };
  }
  return { ...base, kind: "network" };
}

// Loading the kept plants: { kind, message }.
export function describeKeptLoadError(err) {
  const status = err?.response?.status;
  if (status === 429) return { kind: "rate", message: "You are going a bit fast. Wait a moment, then try again." };
  if (status === 404) return { kind: "not-found", message: "This population was not found in this project." };
  if (status === 403) return { kind: "forbidden", message: "You do not have permission to change selections in this project." };
  return { kind: "failed", message: "Could not load the kept plants. Check your connection and try again." };
}

// Loading the Inventory list: { kind, message }.
export function describeInventoryLoadError(err) {
  const status = err?.response?.status;
  if (status === 429) return { kind: "rate", message: "You are going a bit fast. Wait a moment, then try again." };
  if (status === 403) return { kind: "forbidden", message: "You do not have permission to see this project's seed." };
  if (status === 400 && normalizeFieldErrors(err).q !== undefined) return { kind: "search", message: "That search is too long." };
  return { kind: "failed", message: "Could not load your seed lots. Check your connection and try again." };
}

// Saving a cross: describeSeedError plus the repeated pairs of a 409 already_crossed
// (at most 50 sent) and `total`, the count the server's message names.
export function describeCrossError(err) {
  const e = describeSeedError(err);
  const raw = err?.response?.data;
  const pairs = Array.isArray(raw?.pairs)
    ? raw.pairs
        .filter((p) => p && typeof p.motherPlantId === "string" && typeof p.fatherPlantId === "string")
        .map((p) => ({
          motherPlantId: p.motherPlantId,
          motherTag: String(p.motherTag ?? ""),
          fatherPlantId: p.fatherPlantId,
          fatherTag: String(p.fatherTag ?? ""),
          lastPollinatedOn: typeof p.lastPollinatedOn === "string" ? p.lastPollinatedOn : "",
          times: Number(p.times) || 1,
        }))
    : [];
  const named = typeof raw?.message === "string" ? Number(raw.message.match(/^(\d+)/)?.[1]) : NaN;
  return { ...e, pairs, total: Math.max(pairs.length, Number.isFinite(named) ? named : 0) };
}

// Loading the father candidates: { kind, message }.
export function describeFatherLoadError(err) {
  if (err?.response?.status === 429) return { kind: "rate", message: "You are going a bit fast. Wait a moment, then try again." };
  return { kind: "failed", message: "Could not load the plants. Try again." };
}
