import { getAiRun, getLatestPlantAiRun } from "../services/serverCalls";

// The AI runs of single plants, held in memory only (nothing goes to browser storage). The run lives on the
// server; this is the client's view of it, shared by the plant sheet and the plant list so that closing the
// sheet does not lose a run. One entry per plant. While somebody is subscribed and the run is active, the entry
// polls the run: every 5 s, every 30 s while the run waits for the AI or for the daily limit to reset, never
// while the page is hidden, and not at all once the run is in a final state or the session ended (401).
export const ACTIVE_STATUSES = ["queued", "running", "waiting_for_ai", "paused_cap"];
export const FINISHED_STATUSES = ["done", "done_with_errors"];
export const FAST_POLL_MS = 5000;
export const SLOW_POLL_MS = 30000;
export const BACKOFF_AFTER_ERRORS = 3;

export const isActiveRun = (status) => ACTIVE_STATUSES.includes(status);
export const pollDelay = (status) => (status === "waiting_for_ai" || status === "paused_cap" ? SLOW_POLL_MS : FAST_POLL_MS);
export const aiRunKey = (projectId, plantId) => `${projectId}|${plantId}`;

const EMPTY = Object.freeze({ run: undefined, loaded: false, pending: undefined });
const entries = new Map();
let listening = false;
let generation = 0; // bumped by reset(): answers that started before a reset are dropped

const entryFor = (key) => {
  let e = entries.get(key);
  if (!e) {
    e = { snap: EMPTY, subs: new Set(), timer: null, ctx: null, stopped: false, token: 0, inflight: false, errors: 0 };
    entries.set(key, e);
  }
  return e;
};

const publish = (e, patch) => {
  e.snap = { ...e.snap, ...patch };
  e.subs.forEach((cb) => cb());
};

const clearTimer = (e) => {
  if (e.timer) clearTimeout(e.timer);
  e.timer = null;
};

const hidden = () => typeof document !== "undefined" && document.hidden;

function schedule(key) {
  const e = entries.get(key);
  if (!e) return;
  clearTimer(e);
  const run = e.snap.run;
  if (!e.ctx || e.stopped || e.subs.size === 0 || !run || !isActiveRun(run.status) || hidden()) return;
  // After three failures in a row (server down, bad gateway) ask less often.
  const delay = e.errors >= BACKOFF_AFTER_ERRORS ? SLOW_POLL_MS : pollDelay(run.status);
  e.timer = setTimeout(() => poll(key), delay);
}

async function poll(key) {
  const e = entries.get(key);
  if (!e || !e.ctx || e.inflight || e.stopped || hidden()) return;
  const run = e.snap.run;
  if (!run || !isActiveRun(run.status)) return;
  const token = ++e.token;
  e.inflight = true;
  try {
    const next = await getAiRun(e.ctx.userId, e.ctx.projectId, run.id);
    if (token === e.token && next && typeof next === "object") {
      e.errors = 0;
      // A run that just ended wrote new suggestions: a count from before that no longer applies.
      publish(e, isActiveRun(next.status) ? { run: next, error: false } : { run: next, error: false, pending: undefined });
    }
  } catch (err) {
    const status = err?.response?.status;
    // 401: the session is gone (the shared interceptor sends the person to sign in). 403: this run is not theirs.
    if (status === 401 || status === 403) e.stopped = true;
    else if (status === 404 && token === e.token) publish(e, { run: null, error: false });
    else if (token === e.token) {
      e.errors += 1;
      publish(e, { error: true });
    }
  } finally {
    e.inflight = false;
    schedule(key);
  }
}

const resume = () => {
  if (hidden()) return;
  entries.forEach((e, key) => {
    if (e.subs.size && e.snap.run && isActiveRun(e.snap.run.status) && !e.stopped) {
      clearTimer(e);
      poll(key);
    }
  });
};

const onVisibility = () => resume();

const listen = () => {
  if (listening || typeof window === "undefined") return;
  listening = true;
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("focus", resume);
  window.addEventListener("online", resume);
};

const unlisten = () => {
  if (!listening) return;
  listening = false;
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("focus", resume);
  window.removeEventListener("online", resume);
};

const anySubs = () => [...entries.values()].some((e) => e.subs.size > 0);

export const aiRunStore = {
  getSnapshot(key) {
    return entries.get(key)?.snap ?? EMPTY;
  },

  // The callback runs on every change. Polling runs only while at least one subscriber is there.
  subscribe(key, cb) {
    const e = entryFor(key);
    e.subs.add(cb);
    listen();
    schedule(key);
    return () => {
      e.subs.delete(cb);
      if (e.subs.size === 0) clearTimer(e);
      if (!anySubs()) unlisten();
    };
  },

  // Reads the plant's newest run from the server (restores the state when the sheet is opened again).
  async loadLatest(ctx) {
    const key = aiRunKey(ctx.projectId, ctx.plantId);
    const gen = generation;
    const e = entryFor(key);
    e.ctx = ctx;
    e.stopped = false;
    e.errors = 0;
    const token = ++e.token;
    try {
      const run = await getLatestPlantAiRun(ctx.userId, ctx.projectId, ctx.plantId);
      if (gen !== generation) return;
      if (token === e.token) publish(e, { run: run ?? null, loaded: true, error: false });
    } catch (err) {
      if (gen !== generation) return;
      if (err?.response?.status === 401) e.stopped = true;
      if (token === e.token) publish(e, { loaded: true, error: true, run: e.snap.run ?? null });
    }
    schedule(key);
  },

  // The reset count now. Read it before a call goes out and pass it to setRun with the answer.
  generation: () => generation,

  // A run the person just started or retried. `gen` is the generation read before the call went out: an answer
  // that arrives after a reset (another person signed in meanwhile) is dropped.
  setRun(ctx, run, gen = generation) {
    if (gen !== generation) return;
    const key = aiRunKey(ctx.projectId, ctx.plantId);
    const e = entryFor(key);
    e.ctx = ctx;
    e.stopped = false;
    e.errors = 0;
    e.token += 1;
    // A new check has no suggestions yet: what the sheet counted for the last one no longer applies.
    publish(e, { run, loaded: true, error: false, pending: undefined });
    schedule(key);
  },

  // How many suggestions wait for a decision (set by the sheet and by each plant the list loads; the chip reads it).
  setPending(key, pending) {
    const e = entryFor(key);
    if (e.snap.pending !== pending) publish(e, { pending });
  },

  // Forget everything (sign-out or another person signing in): nothing of one account may show for the next.
  reset() {
    generation += 1;
    entries.forEach((e, key) => {
      clearTimer(e);
      e.token += 1; // answers still on their way are ignored
      e.ctx = null;
      e.stopped = false;
      e.errors = 0;
      e.inflight = false;
      if (e.subs.size === 0) entries.delete(key);
      else publish(e, { run: undefined, loaded: false, pending: undefined, error: false });
    });
    if (!anySubs()) unlisten();
  },
};
