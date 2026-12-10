// Sowing and Harvest day helpers: quantities, validation, the next season, copy for
// toasts and previews. Pure functions; no network. The server stays the authority.
import { COUNT_MAX, isIsoDate, parentLabel, seedsLabel, tagList } from "./seeds";

export const SOW_MAX = 1000;
export const SOW_LOTS_MAX = 50;
export const HARVEST_ROWS = 200;
export const SEASONS = ["Spring", "Summer", "Autumn", "Winter"];
const nf = (n) => Number(n ?? 0).toLocaleString();

// ---- Harvest day ----
// Rows are Inventory rows: a lot ("l<id>") or a pollination with no lot yet ("p<id>").
export const harvestKey = (row) => (row.lotId !== null && row.lotId !== undefined ? `l${row.lotId}` : `p${row.pollinationId}`);
export const isLotRow = (row) => row.lotId !== null && row.lotId !== undefined;

export const COUNT_ERROR = "A seed count is a whole number from 0 to 100,000.";
// null when the text is valid or empty; the message otherwise.
export function countTextError(text) {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  return /^\d{1,6}$/.test(t) && Number(t) <= COUNT_MAX ? null : COUNT_ERROR;
}

// { errors: { key: message }, items, sentKeys, total } from the typed text.
export function planHarvestSave({ rows, entries, harvestDate, today, skip = {} }) {
  const errors = {};
  const items = [];
  const sentKeys = [];
  let total = 0;
  const dateBad = !isIsoDate(harvestDate) || harvestDate > today;
  for (const row of rows) {
    const key = harvestKey(row);
    const text = String(entries[key] ?? "").trim();
    if (text === "" || skip[key]) continue;
    const bad = countTextError(text);
    if (bad) {
      errors[key] = bad;
      continue;
    }
    const seedCount = Number(text);
    if (isLotRow(row)) {
      items.push({ lotId: row.lotId, seedCount, version: row.version });
    } else {
      if (dateBad) errors[key] = "Pick a harvest date that is not in the future.";
      else if (harvestDate < row.pollinatedOn) errors[key] = "The harvest cannot be before the pollination.";
      items.push({ pollinationId: row.pollinationId, seedCount, harvestedOn: harvestDate });
    }
    sentKeys.push(key);
    total += seedCount;
  }
  return { errors, items, sentKeys, total };
}

export const savedToast = (count, seeds) => `Saved ${count === 1 ? "1 count" : `${nf(count)} counts`}: ${nf(seeds)} ${seeds === 1 ? "seed" : "seeds"}.`;

// ---- seasons ----
// The season after today's. Winter covers December to February: December rolls to the
// spring of next year, January and February to the spring of this year.
export function nextSeasonAndYear(now = new Date()) {
  const month = now.getMonth();
  const year = now.getFullYear();
  if (month === 11) return { season: "Spring", year: year + 1 };
  if (month <= 1) return { season: "Spring", year };
  if (month <= 4) return { season: "Summer", year };
  if (month <= 7) return { season: "Autumn", year };
  return { season: "Winter", year };
}

// ---- the picker ----
export const qtyNumber = (text) => {
  const t = String(text ?? "").trim();
  return /^\d{1,5}$/.test(t) ? Number(t) : null;
};
// Start at everything left, capped by what the other lots already take.
export const defaultQty = (remaining, used = 0) => Math.max(1, Math.min(remaining ?? 0, SOW_MAX - used));
export const sowableRows = (rows) => rows.filter((r) => r.lotId !== null && r.lotId !== undefined && r.remaining > 0 && r.becomes);

// Groups of sowable rows by what they become, in first-seen order.
export function groupByBecomes(rows) {
  const map = new Map();
  for (const r of rows) {
    const g = map.get(r.becomes.label) ?? { label: r.becomes.label, rows: [], seeds: 0 };
    g.rows.push(r);
    g.seeds += r.remaining;
    map.set(r.becomes.label, g);
  }
  return [...map.values()];
}

// Picks the given rows at their full count while the 1,000 total allows.
export function preselect(rows) {
  const out = {};
  let used = 0;
  for (const r of sowableRows(rows)) {
    if (used >= SOW_MAX || Object.keys(out).length >= SOW_LOTS_MAX) break;
    const q = defaultQty(r.remaining, used);
    out[r.lotId] = String(q);
    used += q;
  }
  return out;
}

// picked: [{ row, text }]. Returns { lotErrors: { lotId: msg }, problems: [msg], total, ok, reason }.
export function validateSowing({ picked, season, year, sownOn, today }) {
  const lotErrors = {};
  const problems = [];
  let total = 0;
  for (const { row, text } of picked) {
    const q = qtyNumber(text);
    if (q === null || q < 1 || q > (row.remaining ?? 0)) lotErrors[row.lotId] = `Sow 1 to ${nf(row.remaining ?? 0)} seeds from this lot.`;
    else total += q;
  }
  if (picked.length === 0) problems.push("Pick at least one lot.");
  if (picked.length > SOW_LOTS_MAX) problems.push("A sowing takes at most 50 lots.");
  if (total > SOW_MAX) problems.push(`A sowing makes at most 1,000 seedlings. Lower the numbers by ${nf(total - SOW_MAX)}.`);
  if (!SEASONS.includes(season)) problems.push("Pick a season.");
  const y = Number(year);
  if (!/^\d{4}$/.test(String(year)) || y < 1900 || y > 2100) problems.push("Year must be between 1900 and 2100.");
  if (!isIsoDate(sownOn) || sownOn > today) problems.push("Pick a sowing date that is not in the future.");
  const ok = problems.length === 0 && Object.keys(lotErrors).length === 0;
  return { lotErrors, problems, total, ok };
}

// The body shared by the preview and the sowing.
export function buildPlan({ picked, season, year, sownOn, fieldId, startNewLine, newLineName }) {
  const name = (newLineName ?? "").trim();
  return {
    items: picked.map(({ row, text }) => ({ lotId: row.lotId, quantity: qtyNumber(text) })),
    sownOn,
    season,
    year: Number(year),
    ...(fieldId ? { fieldId: Number(fieldId) } : {}),
    startNewLine: Boolean(startNewLine),
    ...(name ? { newLineName: name } : {}),
  };
}
// What the preview depends on: never the typed line name.
// The line name is part of it: tags take their prefix from the line name.
export const previewKey = (plan) => JSON.stringify(plan);
export const planKey = (plan) => JSON.stringify(plan);

export const LINE_NAME_RULE = /^[\p{L}\p{N} -]{1,40}$/u;

// How the "Lines" block behaves, from the preview. kind: founder-one | founder-many | pair | many.
export function lineOptions(preview) {
  const groups = preview?.groups ?? [];
  const starting = groups.filter((g) => g.startsNewLine);
  if (starting.length === 1) return { kind: "founder-one" };
  if (starting.length > 1) return { kind: "founder-many" };
  const items = preview?.items ?? [];
  const pair = (i) => `${i.mother?.plantId ?? ""}|${i.father?.plantId ?? ""}`;
  if (items.length > 0 && items.every((i) => pair(i) === pair(items[0]))) {
    return { kind: "pair", lineName: groups[0]?.lineName ?? "" };
  }
  return { kind: "many" };
}

// ---- copy ----
export const tagsText = (g) => (g.firstTag && g.lastTag ? (g.firstTag === g.lastTag ? g.firstTag : `${g.firstTag} to ${g.lastTag}`) : "");

export function sowToast(sowing) {
  if (sowing.replayed) return "Already sown. Nothing was added twice.";
  const pops = sowing.populations ?? [];
  if (pops.length === 1) {
    const p = pops[0];
    const tags = tagsText(p);
    return `Sowed ${nf(sowing.total)} seeds into ${p.label}${tags ? `, tags ${tags}` : ""}.`;
  }
  const labels = pops.map((p) => p.label);
  const names = labels.length > 1 ? `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}` : labels[0] ?? "the lines";
  return `Sowed ${nf(sowing.total)} seeds into ${names}.`;
}

export const undoneToast = (sowing) => {
  const plants = (sowing?.populations ?? []).reduce((n, p) => n + (p.plantCount ?? 0), 0);
  const total = sowing?.total ?? plants;
  return `Undone. ${nf(plants || total)} seedlings were removed and ${nf(total)} seeds went back to their lots.`;
};

// A preview item's parents: one tag for a selfed plant.
export const pairLabel = (item) => parentLabel({ ...item, isSelf: item.isSelf ?? (item.father?.plantId ?? null) === (item.mother?.plantId ?? null) });

// "RA-004, RA-009 and 2 more" for the parents of some preview items.
export function parentsText(items) {
  const seen = [];
  for (const i of items) {
    const label = pairLabel(i);
    if (label && !seen.includes(label)) seen.push(label);
  }
  return tagList(seen, 2);
}

export const lotsText = (n) => `${nf(n)} ${n === 1 ? "lot" : "lots"}`;
export const seedlingsText = (n) => `${nf(n)} ${n === 1 ? "seedling" : "seedlings"}`;
export { seedsLabel };

// A new request id: crypto's when there is one.
export function newRequestId() {
  const c = typeof window !== "undefined" ? window.crypto : undefined;
  if (c?.randomUUID) return c.randomUUID();
  const hex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`;
}

// The sowing's tags for the undo text: "RA-S1-001 to RA-S1-240 and RA-S2-001 to RA-S2-380".
export function sowingTagsText(sowing) {
  const parts = (sowing?.populations ?? []).filter((p) => p.firstTag).map((p) => tagsText(p));
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
}
