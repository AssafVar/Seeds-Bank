// Selection targets: per-trait weight, wanted value and cut limits. Pure
// functions; no network. The server stays the authority on every rule.
import { errorDetails } from "./traits";

export const WEIGHTS = [0, 1, 2, 3, 4, 5];
const RANKED = ["number", "scale", "boolean"];
const NUMBER_LIMIT = 1e12; // numeric(18,6) on the server
const present = (v) => v !== null && v !== undefined && v !== "";

export const isRankedType = (type) => RANKED.includes(type);

export const targetOf = (trait) => ({
  weight: 0,
  desiredOptionId: null,
  cutMin: null,
  cutMax: null,
  cutOptionId: null,
  cutBool: null,
  ...(trait.target ?? {}),
});

const hasDirection = (trait) => trait.direction === "higher" || trait.direction === "lower";
const hasLimit = (trait) => {
  const t = targetOf(trait);
  return present(t.cutMin) || present(t.cutMax) || present(t.cutOptionId) || present(t.cutBool);
};

const sortedOptions = (trait) => [...(trait.options ?? [])].sort((a, b) => a.position - b.position);
const optionLabel = (trait, id) => (trait.options ?? []).find((o) => o.id === id)?.label ?? "";
const levelOf = (trait, id) => sortedOptions(trait).findIndex((o) => o.id === id) + 1;

// ---- Status ----
// { id, label, needsInput }. Never colour alone: the component adds an icon.
export function targetStatus(trait) {
  const t = targetOf(trait);
  if (trait.type === "text") return { id: "notes", label: "Notes only", needsInput: false };
  if (trait.type === "scale" && present(t.cutOptionId) && !hasDirection(trait)) {
    return { id: "needs-direction", label: "Needs a direction", needsInput: true };
  }
  if (t.weight > 0) {
    if (trait.type === "category") {
      if (!present(t.desiredOptionId)) return { id: "needs-wanted", label: "Needs a wanted value", needsInput: true };
    } else if (!hasDirection(trait)) {
      return { id: "needs-direction", label: "Needs a direction", needsInput: true };
    }
    return { id: "counts", label: `Counts ${t.weight} of 5`, needsInput: false };
  }
  if (hasLimit(trait)) return { id: "cuts", label: "Cuts only", needsInput: false };
  return { id: "unused", label: "Not used", needsInput: false };
}

// How many traits have a limit that applies (the number in "cuts on N").
export const cuttingCount = (traits) => traits.filter(isCutting).length;

// Counts toward the ranking.
export const isCounting = (trait) => targetStatus(trait).id === "counts";
// A limit that actually applies (a scale limit needs a direction).
const isCutting = (trait) => {
  const id = targetStatus(trait).id;
  return (id === "counts" || id === "cuts") && hasLimit(trait);
};

// ---- Summary ----
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// { headline, needs: [trait], needsText, note }. `traits` are the active ones.
export function targetSummary(traits) {
  const counting = traits.filter(isCounting);
  const cuts = traits.filter(isCutting);
  const cutOnly = traits.filter((t) => targetStatus(t).id === "cuts");
  const needs = traits.filter((t) => targetStatus(t).needsInput);
  let headline;
  if (traits.length > 0 && traits.every((t) => t.type === "text")) {
    headline = "Only text traits so far. Text is for notes, so nothing can be ranked yet. Add a number, scale, category or yes/no trait.";
  } else if (counting.length > 0) {
    headline = `Ranking uses ${plural(counting.length, "trait", "traits")}${cuts.length ? ` and cuts on ${cuts.length}` : ""}.`;
  } else if (cutOnly.length > 0) {
    headline = `No trait counts toward the ranking yet. ${plural(cutOnly.length, "trait only cuts", "traits only cut")} plants.`;
  } else {
    headline = "No targets yet. Give a trait a weight from 1 to 5 and it will count toward the ranking.";
  }
  return {
    headline,
    needs,
    needsText: needs.length ? `${plural(needs.length, "trait needs", "traits need")} your input to take part:` : "",
    note: "One set of targets for the whole project. Every population is ranked against it.",
  };
}

// Nothing set on any active trait that can be ranked.
export const noTargetsYet = (traits) => !traits.some((t) => t.type !== "text" && (targetOf(t).weight > 0 || hasLimit(t)));

// Share of the ranking per counting trait, as whole percents. Others are null.
export function weightShares(traits) {
  const counting = traits.filter(isCounting);
  const sum = counting.reduce((s, t) => s + targetOf(t).weight, 0);
  return Object.fromEntries(traits.map((t) => [t.id, isCounting(t) && sum > 0 ? Math.round((targetOf(t).weight / sum) * 100) : null]));
}

// ---- Row summary ----
export const directionWord = (trait, direction) => {
  if (direction === "higher") return trait.type === "boolean" ? "Yes is better" : "Higher is better";
  if (direction === "lower") return trait.type === "boolean" ? "No is better" : "Lower is better";
  return "Not ranked";
};

// "Higher is better · Cut below 45 g". The status chip carries the status; empty when there is nothing more to say.
export function targetLine(trait) {
  if (trait.type === "text") return "";
  const t = targetOf(trait);
  const parts = [];
  if (trait.type === "category") {
    if (present(t.desiredOptionId)) parts.push(`Wanted ${optionLabel(trait, t.desiredOptionId)}`);
  } else if (t.weight > 0 || hasLimit(trait)) {
    parts.push(directionWord(trait, hasDirection(trait) ? trait.direction : "none"));
  }
  const unit = trait.unit ? ` ${trait.unit}` : "";
  if (present(t.cutMin)) parts.push(`Cut below ${t.cutMin}${unit}`);
  if (present(t.cutMax)) parts.push(`Cut above ${t.cutMax}${unit}`);
  if (present(t.cutOptionId)) {
    // A category cut is always "not the wanted value" in the UI, and the next save writes it so.
    const kept = present(t.desiredOptionId) ? t.desiredOptionId : t.cutOptionId;
    parts.push(trait.type === "scale" ? `Cut worse than level ${levelOf(trait, t.cutOptionId)}` : `Only ${optionLabel(trait, kept)} is kept`);
  }
  if (present(t.cutBool)) parts.push(`Must be ${t.cutBool ? "Yes" : "No"}`);
  return parts.join(" · ");
}

// ---- Drafts ----
// A draft is what the form holds: text for inputs, strings for selects.
const str = (v) => (present(v) ? String(v) : "");

export function draftFromTrait(trait) {
  const t = targetOf(trait);
  return {
    direction: hasDirection(trait) ? trait.direction : "none",
    weight: t.weight,
    desiredOptionId: str(t.desiredOptionId),
    cutMin: str(t.cutMin),
    cutMax: str(t.cutMax),
    cutOptionId: trait.type === "scale" ? str(t.cutOptionId) : "",
    cutBool: present(t.cutBool) ? String(t.cutBool) : "",
    cutNotWanted: trait.type === "category" && present(t.cutOptionId),
  };
}

// Accepts "," as the decimal mark. Returns null (empty), a number, or NaN.
export function parseDecimal(text) {
  const s = String(text ?? "").trim().replace(",", ".");
  if (s === "") return null;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
  if ((s.split(".")[1] ?? "").length > 6) return NaN;
  return Number(s);
}

const toId = (s) => (s === "" || s === null || s === undefined ? null : Number(s));

export const directionChanged = (trait, draft) => ranked(trait) && (hasDirection(trait) ? trait.direction : "none") !== draft.direction;
const ranked = (trait) => isRankedType(trait.type);

// The PUT body. Fields not valid for the type are null; text sends weight 0 only.
export function buildTargetBody(trait, draft) {
  if (trait.type === "text") return { weight: 0 };
  const body = { weight: draft.weight, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: null, cutBool: null };
  switch (trait.type) {
    case "number":
      body.cutMin = parseDecimal(draft.cutMin);
      body.cutMax = parseDecimal(draft.cutMax);
      break;
    case "scale":
      body.cutOptionId = toId(draft.cutOptionId);
      break;
    case "category":
      body.desiredOptionId = toId(draft.desiredOptionId);
      body.cutOptionId = draft.cutNotWanted && body.desiredOptionId !== null ? body.desiredOptionId : null;
      break;
    case "boolean":
      body.cutBool = draft.cutBool === "" ? null : draft.cutBool === "true";
      break;
    default:
      break;
  }
  return body;
}

// True when the draft would change something on the server.
export function isDirty(trait, draft) {
  if (!draft) return false;
  if (directionChanged(trait, draft)) return true;
  const a = buildTargetBody(trait, draft);
  const b = buildTargetBody(trait, draftFromTrait(trait));
  return JSON.stringify(a, (k, v) => (typeof v === "number" && Number.isNaN(v) ? "NaN" : v)) !== JSON.stringify(b);
}

// ---- Validation ----
// errors block saving; warnings do not. Keys: cutMin, cutMax.
export function validateDraft(trait, draft) {
  const errors = {};
  const warnings = {};
  if (trait.type !== "number") return { errors, warnings };
  const lo = parseDecimal(draft.cutMin);
  const hi = parseDecimal(draft.cutMax);
  const check = (key, v) => {
    if (Number.isNaN(v)) errors[key] = "Enter a number.";
    else if (v !== null && Math.abs(v) >= NUMBER_LIMIT) errors[key] = "That number is too large.";
  };
  check("cutMin", lo);
  check("cutMax", hi);
  if (!errors.cutMin && !errors.cutMax && lo !== null && hi !== null && lo > hi) {
    errors.cutMin = "The lowest allowed value cannot be higher than the highest.";
    errors.cutMax = errors.cutMin;
  }
  const min = present(trait.min) ? Number(trait.min) : null;
  const max = present(trait.max) ? Number(trait.max) : null;
  if (min !== null || max !== null) {
    const unit = trait.unit ? ` ${trait.unit}` : "";
    const range = `${trait.name} is recorded between ${min ?? "no minimum"} and ${max ?? "no maximum"}${unit}. This limit is outside that range.`;
    for (const [key, v] of [["cutMin", lo], ["cutMax", hi]]) {
      if (errors[key] || v === null) continue;
      if ((min !== null && v < min) || (max !== null && v > max)) warnings[key] = range;
    }
  }
  return { errors, warnings };
}

export const hasErrors = (validation) => Object.keys(validation.errors).length > 0;

// What the scale limit means, for the helper text under it.
export function scaleCutHelp(trait, draft) {
  if (draft.direction !== "higher" && draft.direction !== "lower") return "Pick which way is better first, so Seeds-Bank knows which end is worse.";
  const level = levelOf(trait, toId(draft.cutOptionId));
  if (!level) return "";
  return draft.direction === "higher" ? `Higher is better: plants below level ${level} are cut.` : `Lower is better: plants above level ${level} are cut.`;
}

// ---- Saving ----
// Toast text after a save, based on the saved trait.
export function savedMessage(saved) {
  const base = `Target for “${saved.name}” saved.`;
  const id = targetStatus(saved).id;
  if (id === "needs-direction") return `${base} It will not take part until you pick a direction.`;
  if (id === "needs-wanted") return `${base} It will not take part until you pick a wanted value.`;
  return base;
}

// Reads a failed target save. { message, fields, refresh, gone }
export function targetErrorInfo(err, { directionSaved = false } = {}) {
  const info = errorDetails(err, "");
  const network = info.status === null || info.status >= 500;
  if (info.status === 404) return { message: "That trait no longer exists. The list was refreshed.", fields: {}, refresh: true, gone: true };
  if (info.status === 403) return { message: "You do not have permission to change traits in this project.", fields: {}, refresh: false };
  if (info.status === 429) return { message: "Too many changes at once. Wait a moment and try again. Your changes are still here.", fields: {}, refresh: false };
  if (network) {
    return {
      message: directionSaved ? "The direction was saved, but the target was not. Try saving again." : "Could not save the target. Check your connection and try again. Your changes are still here.",
      fields: {},
      refresh: false,
    };
  }
  const prefix = directionSaved ? "The direction was saved, but the target was not. " : "";
  if (info.code === "invalid_option") return { message: "That option no longer exists. The list was refreshed.", fields: {}, refresh: true };
  if (info.code === "invalid_input" && (info.field === "cutMin" || info.field === "cutMax")) {
    const text = "The lowest allowed value cannot be higher than the highest.";
    return { message: `${prefix}${text}`, fields: { cutMin: text, cutMax: text }, refresh: false };
  }
  if (info.code === "out_of_range") {
    const text = "That number is too large or too small.";
    const fields = info.field === "cutMin" || info.field === "cutMax" ? { [info.field]: text } : { cutMin: text, cutMax: text };
    return { message: `${prefix}${text}`, fields, refresh: false };
  }
  return { message: `${prefix}${info.message || "Could not save the target. Your changes are still here."}`, fields: {}, refresh: false };
}
