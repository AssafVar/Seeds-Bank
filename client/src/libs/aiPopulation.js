// Pure helpers for "group a population with AI" (step 9, C3): run statuses, copy, the draft traits the person
// edits, and the approve payload. Nothing here touches the network or browser storage.

export const ACTIVE_STATUSES = ["queued", "running", "waiting_for_ai", "paused_cap"];
export const SLOW_STATUSES = ["waiting_for_ai", "paused_cap"];
export const POLL_MS = 5000;
export const POLL_SLOW_MS = 30000;

export const isActiveStatus = (status) => ACTIVE_STATUSES.includes(status);

// null = stop polling (a terminal status: awaiting_approval, approved, done, done_with_errors, cancelled, failed).
export const pollDelay = (status) => (!isActiveStatus(status) ? null : SLOW_STATUSES.includes(status) ? POLL_SLOW_MS : POLL_MS);

// ---- wording ----

const half = (n) => {
  const rounded = Math.round(n * 2) / 2;
  return Number.isInteger(rounded) ? String(rounded) : `${Math.floor(rounded)}½`;
};

const minutes = (n) => `about ${n} ${n === 1 ? "minute" : "minutes"}`;
export const durationLabel = (minutesValue) => {
  if (typeof minutesValue !== "number" || !Number.isFinite(minutesValue) || minutesValue <= 0) return null;
  return minutesValue >= 90 ? `about ${half(minutesValue / 60)} hours` : minutes(Math.max(1, Math.round(minutesValue)));
};

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

// "today at 08:00", "tomorrow at 08:00" or "Friday at 08:00", in the phone's own time zone. null for a bad date.
export const whenLabel = (value, now = new Date()) => {
  const d = value instanceof Date ? value : new Date(value);
  if (!value || Number.isNaN(d.getTime())) return null;
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (sameDay(d, now)) return `today at ${time}`;
  if (sameDay(d, tomorrow)) return `tomorrow at ${time}`;
  return `${d.toLocaleDateString([], { weekday: "long" })} at ${time}`;
};

export const plantsWord = (n) => `${n} ${n === 1 ? "plant" : "plants"}`;
export const traitsWord = (n) => `${n} ${n === 1 ? "trait" : "traits"}`;

// Fixed client copy for a run's error code. Never the server's text and never anything the AI said.
export const RUN_ERROR_COPY = {
  timeout: "The AI took too long on some plants.",
  empty: "The AI gave no answer for some plants.",
  truncated: "The AI gave an unfinished answer for some plants.",
  invalid_output: "The AI gave an answer we could not use for some plants.",
  interrupted: "The AI was interrupted on some plants.",
  write_failed: "Some answers could not be saved.",
  storage_error: "Some photos could not be read.",
  prompt_too_large: "Some plants had too much text to check.",
  no_readable_photos: "Some photos could not be read.",
  ai_unavailable: "The AI on our server is not available right now.",
  consent_withdrawn: "AI help was switched off.",
  not_enough_plants: "Too few plants with readable photos to find traits. Add photos to more plants and try again.",
};
export const runErrorCopy = (code) => RUN_ERROR_COPY[code] ?? "Something went wrong on our server.";

export const START_ERROR_COPY = {
  no_photos: "None of these plants has a photo yet. Add photos first. The AI only looks at plants with photos.",
  queue_full: "The AI queue is full right now. Try again in a few minutes.",
  ai_unavailable: "AI help is not available on this server.",
  not_awaiting_approval: "These traits were already approved or stopped. Showing the latest state.",
  run_active: "The AI is already working on this population. Showing its progress.",
  rate: "Too many tries in a short time. Wait a minute and try again.",
  fallback: "Could not start the AI. Try again.",
};

// The fixed text for a failed start, approve, stop or retry. `retryAfter` is the Retry-After header in seconds.
export const startErrorCopy = (err, now = new Date()) => {
  const status = err?.response?.status;
  const code = err?.response?.data?.code;
  if (code === "daily_propose_limit") {
    const seconds = Number(err?.response?.headers?.["retry-after"]);
    const when = Number.isFinite(seconds) && seconds > 0 ? whenLabel(new Date(now.getTime() + seconds * 1000), now) : null;
    return when ? `You have started as many AI checks as are allowed today. You can start again ${when}.` : "You have started as many AI checks as are allowed today. Try again tomorrow.";
  }
  if (START_ERROR_COPY[code]) return START_ERROR_COPY[code];
  if (status === 429) return START_ERROR_COPY.rate;
  if (!err?.response) return "No signal. Nothing was changed. Try again when you are back online.";
  return START_ERROR_COPY.fallback;
};

// ---- draft traits ----

export const TYPE_LABEL = { category: "Category", scale: "Scale", boolean: "Yes or no" };
export const KIND_LABEL = { fruit: "Fruit", leaf: "Leaf", plant: "Plant" };
export const typeLabel = (t) => TYPE_LABEL[t] ?? "Trait";
export const kindLabel = (k) => KIND_LABEL[k] ?? "Plant";

export const MAX_NAME = 100;
export const MAX_TEXT = 300;
export const MAX_OPTIONS = 12;
export const MIN_OPTIONS = 2;

export const PLANT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));

// The draft the person edits: copied field by field from the proposal, so nothing else the server or the AI put
// in the JSON can travel on into the approve call. Example plant ids are kept only as plain strings; no URL is
// ever read from the proposal.
export function draftFromProposal(proposal) {
  const traits = Array.isArray(proposal?.traits) ? proposal.traits : [];
  return traits.map((t, i) => ({
    key: str(t?.key) || `t${i + 1}`,
    name: str(t?.name),
    type: str(t?.type),
    kind: str(t?.kind),
    howToJudge: str(t?.howToJudge),
    lessReliable: t?.lessReliable === true,
    existingTraitId: Number.isInteger(t?.existingTraitId) ? t.existingTraitId : null,
    reuse: Number.isInteger(t?.existingTraitId),
    on: true,
    options: (Array.isArray(t?.options) ? t.options : []).map((o) => ({
      label: str(o?.label),
      note: str(o?.note),
      examplePlantIds: (Array.isArray(o?.examplePlantIds) ? o.examplePlantIds : []).filter((id) => typeof id === "string" && PLANT_ID_PATTERN.test(id)).slice(0, 3),
    })),
  }));
}

const hasControl = (text) =>
  [...text].some((ch) => {
    const c = ch.codePointAt(0);
    return c < 32 || c === 127 || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2060 && c <= 0x2064) || c === 0xfeff;
  });
const norm = (s) => s.trim().toLowerCase();

// { [index]: { name?, howToJudge?, options?: { [j]: text }, optionCount? } } for the switched-on traits only.
// `takenNames`: names of traits the project already has.
export function validateDraft(draft, takenNames = []) {
  const taken = new Set(takenNames.map(norm));
  const errors = {};
  draft.forEach((t, i) => {
    if (!t.on || t.reuse) return;
    const e = {};
    const name = norm(t.name);
    if (!name) e.name = "Give this trait a name.";
    else if (t.name.trim().length > MAX_NAME) e.name = `Use at most ${MAX_NAME} characters.`;
    else if (draft.some((u, k) => k !== i && u.on && !u.reuse && norm(u.name) === name)) e.name = "Two traits have the same name.";
    else if (taken.has(name)) e.name = `You already have a trait called “${t.name.trim()}”. Rename this one${t.existingTraitId !== null ? " or use your existing trait" : ""}.`;
    if (t.howToJudge.length > MAX_TEXT) e.howToJudge = `Use at most ${MAX_TEXT} characters.`;
    if (t.type === "category" || t.type === "scale") {
      t.options.forEach((o, j) => {
        const label = norm(o.label);
        const oe = !label
          ? "Give this option a name."
          : hasControl(o.label)
            ? "Use plain text only."
            : o.label.trim().length > MAX_NAME
            ? `Use at most ${MAX_NAME} characters.`
            : t.options.some((p, k) => k < j && norm(p.label) === label)
              ? "Two options have the same name."
              : null;
        if (oe) (e.options = e.options || {})[j] = oe;
      });
      if (t.type === "category" && t.options.length < MIN_OPTIONS) e.optionCount = "A trait needs at least two options.";
    }
    t.options.forEach((o, j) => {
      if (o.note.length > MAX_TEXT) (e.notes = e.notes || {})[j] = `Use at most ${MAX_TEXT} characters.`;
    });
    if (Object.keys(e).length) errors[i] = e;
  });
  return errors;
}

// The body of the approve call, built field by field from the edited draft (never by spreading the proposal).
// Only switched-on traits are sent. A trait that reuses one of the person's own goes with its id and untouched text.
export function buildApprovePayload(draft, notifyByEmail) {
  const traits = draft
    .filter((t) => t.on)
    .map((t) => {
      const out = {
        key: t.key,
        name: t.name.trim(),
        type: t.type,
        howToJudge: t.howToJudge.trim() || null,
        options: t.options.map((o) => ({ label: o.label.trim(), note: o.note.trim() || null })),
      };
      if (t.reuse && t.existingTraitId !== null) out.existingTraitId = t.existingTraitId;
      return out;
    });
  return { traits, notifyByEmail: notifyByEmail === true };
}

// What a failed approve means for the screen. `active` = the draft indexes that were sent, in order (the server's
// traits[i] counts only those). Returns { banner, clash, perTrait, refresh }:
//   clash      { index, name } when a name is taken (nothing was added)
//   perTrait   { [draftIndex]: { name?, general? } }
//   refresh    true when the run is no longer waiting for approval (read the latest run again)
//   consent    "required" | "version" when the consent sheet must open
export function parseApproveError(err, draft) {
  const status = err?.response?.status;
  const data = err?.response?.data ?? {};
  const code = data.code;
  const active = draft.map((t, i) => (t.on ? i : -1)).filter((i) => i >= 0);
  const out = { banner: null, clash: null, perTrait: {}, refresh: false, consent: null };
  const indexOf = (field) => {
    const m = /traits\[(\d+)\]/i.exec(typeof field === "string" ? field : "");
    return m ? active[Number(m[1])] ?? null : null;
  };
  if (code === "ai_consent_required") return { ...out, consent: "required" };
  if (code === "consent_version") return { ...out, consent: "version" };
  if (code === "name_taken") {
    const index = indexOf(data.field);
    const name = index !== null ? draft[index].name.trim() : "";
    return { ...out, clash: { index, name }, banner: "Nothing was added.", perTrait: index !== null ? { [index]: { name: `You already have a trait called “${name}”. Rename this one${draft[index].existingTraitId !== null ? " or use your existing trait" : ""}.` } } : {} };
  }
  if (code === "not_awaiting_approval") return { ...out, refresh: true, banner: START_ERROR_COPY.not_awaiting_approval };
  if (status === 400 && data.errors && typeof data.errors === "object") {
    Object.keys(data.errors).forEach((key) => {
      const index = indexOf(key);
      if (index === null) return;
      const entry = (out.perTrait[index] = out.perTrait[index] || {});
      if (/\.name$/i.test(key)) entry.name = "Check this name.";
      else entry.general = "Check this trait’s text and options.";
    });
    return { ...out, banner: "Nothing was added. Check the traits marked below." };
  }
  if ((status === 400 || status === 404 || status === 409) && data.field) {
    const index = indexOf(data.field);
    if (index !== null) {
      out.perTrait[index] = { general: "Check this trait." };
      return { ...out, banner: "Nothing was added. Check the trait marked below." };
    }
  }
  return { ...out, banner: startErrorCopy(err) };
}

// Time guide for the start card: about 7 minutes per plant with a photo, plus about 1 hour to find the traits.
export const estimateMinutes = (withPhotos) => 60 + 7 * withPhotos;
export const estimateLabel = (withPhotos) => {
  if (!Number.isInteger(withPhotos) || withPhotos < 0) return null;
  const hours = Math.max(1, Math.round(estimateMinutes(withPhotos) / 60));
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
};

// What the run will take, from the plants with photos and what is left of today's limit. `over` is true when the
// plants do not fit into today: the run then pauses overnight and carries on each morning.
export function scorePlan({ withPhotos, dailyLimit, usedToday }) {
  if (!Number.isInteger(withPhotos) || withPhotos < 0) return null;
  const limit = Number(dailyLimit) || 0;
  const left = limit > 0 ? Math.max(0, limit - (Number(usedToday) || 0)) : Infinity;
  const over = limit > 0 && withPhotos > left;
  const days = over ? 1 + Math.ceil((withPhotos - left) / limit) : 1;
  return { withPhotos, limit, over, days, hours: estimateLabel(withPhotos) };
}

const withPhotosWord = (n) => `${n} ${n === 1 ? "plant" : "plants"} with photos`;
export const planSummary = (plan) => (plan.over ? `${withPhotosWord(plan.withPhotos)}, ready in about ${plan.days} days.` : `${withPhotosWord(plan.withPhotos)}, ${plan.hours}.`);
export const planConfirmText = (plan) =>
  !plan
    ? "Then the AI starts scoring every plant that has a photo. It can take several hours and you can close the app."
    : plan.over
      ? `Then the AI starts scoring ${plantsWord(plan.withPhotos)} that have photos. It takes about ${plan.days} days, ${plan.limit} plants a day, and you can close the app.`
      : `Then the AI starts scoring ${plantsWord(plan.withPhotos)} that have photos. It takes ${plan.hours} and you can close the app.`;
export const planDaysText = (plan) =>
  `The AI checks ${plan.limit} plants a day. Your ${withPhotosWord(plan.withPhotos)} need ${plan.days} days. It pauses overnight and carries on by itself each morning. You can close the app.`;
