// Observation helpers: dates, drafts, validation, request bodies and server
// error mapping for recording trait values on a plant. Pure; no network.

export const NOTE_LIMIT = 500;
export const TEXT_VALUE_LIMIT = 500;
export const HISTORY_PAGE_SIZE = 10;

const pad = (n) => String(n).padStart(2, "0");

// The local calendar day as yyyy-MM-dd (the server's own "today" is UTC, but
// it accepts one day ahead, so a local date is never wrongly refused).
export const localToday = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "Today", "5 Sep", or "5 Sep 2025" for another year.
export const formatObservedOn = (iso, today = localToday()) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return "";
  if (iso.slice(0, 10) === today) return "Today";
  const base = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
  return m[1] === today.slice(0, 4) ? base : `${base} ${m[1]}`;
};

export const sortedOptions = (trait) => [...(trait.options ?? [])].sort((a, b) => a.position - b.position);

// An observation or latest value as text, in full (no truncation).
export const formatObservationValue = (trait, obs) => {
  if (!obs) return "";
  switch (trait.type) {
    case "number":
      return `${obs.value}${trait.unit ? ` ${trait.unit}` : ""}`;
    case "scale": {
      const level = sortedOptions(trait).findIndex((o) => o.id === obs.optionId) + 1;
      return level > 0 ? `${level} ${obs.optionLabel ?? ""}`.trim() : obs.optionLabel ?? "";
    }
    case "category":
      return obs.optionLabel ?? "";
    case "boolean":
      return obs.value === true ? "Yes" : obs.value === false ? "No" : "";
    default:
      return String(obs.value ?? "");
  }
};

// ---- Drafts ----
// A draft keeps every input as a string: number "12.5", scale/category the
// option id, boolean "yes"/"no", text as typed.
export const newDraft = (trait, date) => ({
  traitId: trait.id,
  editId: null,
  original: null,
  value: "",
  date,
  note: "",
  showNote: false,
  touched: false,
  errors: {},
  general: "",
  retry: false,
  busy: false,
});

export const draftFromObservation = (trait, obs) => ({
  ...newDraft(trait, obs.observedOn),
  editId: obs.id,
  original: obs,
  note: obs.note ?? "",
  showNote: Boolean(obs.note),
  value:
    trait.type === "scale" || trait.type === "category"
      ? String(obs.optionId ?? "")
      : trait.type === "boolean"
        ? obs.value === true ? "yes" : obs.value === false ? "no" : ""
        : String(obs.value ?? ""),
});

const NUMBER_PATTERN = /^[-+]?(\d+([.,]\d*)?|[.,]\d+)$/;
export const parseNumber = (text) => {
  const t = String(text).trim();
  if (!NUMBER_PATTERN.test(t)) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

const has = (v) => v !== null && v !== undefined && v !== "";

export const rangeText = (trait) => {
  const unit = trait.unit ? ` ${trait.unit}` : "";
  if (has(trait.min) && has(trait.max)) return `between ${trait.min} and ${trait.max}${unit}`;
  if (has(trait.min)) return `at least ${trait.min}${unit}`;
  if (has(trait.max)) return `at most ${trait.max}${unit}`;
  return "";
};

export const valueHint = (trait) => {
  if (trait.type === "text") return `Up to ${TEXT_VALUE_LIMIT} characters`;
  if (trait.type !== "number") return "";
  const range = has(trait.min) && has(trait.max) ? `${trait.min}–${trait.max}${trait.unit ? ` ${trait.unit}` : ""}` : rangeText(trait);
  const dir = trait.direction === "higher" ? "Higher is better" : trait.direction === "lower" ? "Lower is better" : "";
  return [range, dir].filter(Boolean).join(" · ");
};

// -> { value?, date?, note? } messages; empty object when the draft is fine.
export const validateDraft = (trait, draft, today = localToday()) => {
  const errors = {};
  const v = draft.value;
  switch (trait.type) {
    case "number": {
      const n = parseNumber(v);
      if (n === null) errors.value = "Enter a number.";
      else if ((has(trait.min) && n < trait.min) || (has(trait.max) && n > trait.max)) errors.value = `${trait.name} must be ${rangeText(trait)}.`;
      break;
    }
    case "scale":
      if (!v) errors.value = "Pick a level.";
      break;
    case "category":
      if (!v) errors.value = "Pick an option.";
      break;
    case "boolean":
      if (!v) errors.value = "Choose Yes or No.";
      break;
    default:
      if (!v.trim()) errors.value = "Write a few words.";
      else if (v.length > TEXT_VALUE_LIMIT) errors.value = `Keep it under ${TEXT_VALUE_LIMIT} characters.`;
  }
  if (!draft.date) errors.date = "Pick a date.";
  else if (draft.date > today) errors.date = "The date cannot be in the future.";
  if (draft.note.length > NOTE_LIMIT) errors.note = `Keep the note under ${NOTE_LIMIT} characters.`;
  return errors;
};

// The value part of a request: a real JSON number / boolean / string, or an option id.
export const valuePart = (trait, draft) => {
  switch (trait.type) {
    case "number":
      return { value: parseNumber(draft.value) };
    case "scale":
    case "category":
      return { optionId: Number(draft.value) };
    case "boolean":
      return { value: draft.value === "yes" };
    default:
      return { value: draft.value.trim() };
  }
};

// Source is always "typed" here: measured values come from devices later.
export const createItem = (trait, draft) => ({
  traitId: trait.id,
  ...valuePart(trait, draft),
  observedOn: draft.date,
  ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
  source: "typed",
});

export const updateBody = (trait, draft) => ({
  ...valuePart(trait, draft),
  observedOn: draft.date,
  note: draft.note.trim() ? draft.note.trim() : null,
});

// The same observation as it was, to re-create it (undo of a delete).
export const itemFromObservation = (obs) => ({
  traitId: obs.traitId,
  ...(obs.optionId !== null && obs.optionId !== undefined ? { optionId: obs.optionId } : { value: obs.value }),
  observedOn: obs.observedOn,
  ...(obs.note ? { note: obs.note } : {}),
  source: obs.source ?? "typed",
});

// The request that puts an observation back as it was (undo of an edit).
export const bodyFromObservation = (obs) => ({
  ...(obs.optionId !== null && obs.optionId !== undefined ? { optionId: obs.optionId } : { value: obs.value }),
  observedOn: obs.observedOn,
  note: obs.note ?? null,
});

// ---- Server errors ----
export const GONE_MESSAGE = "This plant or trait no longer exists. The list has been refreshed.";
export const NETWORK_MESSAGE = "Could not save. Your entry is kept. Check the connection and try again.";

const inputOf = (field) => {
  const last = String(field ?? "").split(".").pop().replace(/\[\d+\]$/, "").toLowerCase();
  if (last === "value" || last === "optionid") return "value";
  if (last === "observedon") return "date";
  if (last === "note") return "note";
  return null;
};

// -> { gone, retry, archived, fields: {value?, date?, note?}, general }
export function observationFailure(err, fallback = "Could not save. Nothing was changed.") {
  const status = err?.response?.status;
  if (!err?.response) return { gone: false, retry: true, archived: false, fields: {}, general: NETWORK_MESSAGE };
  if (status === 404) return { gone: true, retry: false, archived: false, fields: {}, general: GONE_MESSAGE };
  // The server turned the sign-in down (401), or it is another account's than the route's (403): nothing
  // was saved. The screen asks for a new sign-in (`signIn`), and nothing else is lost.
  if (status === 401) return { gone: false, retry: false, archived: false, signIn: true, fields: {}, general: "Sign in to save this value. Nothing was changed." };
  if (status === 403) return { gone: false, retry: false, archived: false, signIn: true, fields: {}, general: "This sign-in is for another account, so this value was not saved. Sign in again. Nothing was changed." };
  const data = err.response.data;
  if (status >= 500) return { gone: false, retry: true, archived: false, fields: {}, general: NETWORK_MESSAGE };
  if (data && typeof data === "object") {
    if (typeof data.message === "string" && data.message) {
      const target = inputOf(data.field);
      if (target) return { gone: false, retry: false, archived: false, fields: { [target]: data.message }, general: "" };
      return { gone: false, retry: false, archived: data.code === "trait_archived", fields: {}, general: data.message };
    }
    // ASP.NET model-binding errors: { errors: { "Items[0].Note": ["..."] } }
    if (data.errors && typeof data.errors === "object") {
      const fields = {};
      let general = "";
      Object.entries(data.errors).forEach(([key, messages]) => {
        const text = Array.isArray(messages) ? messages[0] : String(messages);
        const target = inputOf(key);
        if (target && !fields[target]) fields[target] = text;
        else if (!target && !general) general = text;
      });
      if (Object.keys(fields).length || general) return { gone: false, retry: false, archived: false, fields, general };
    }
  }
  return { gone: false, retry: false, archived: false, fields: {}, general: fallback };
}
