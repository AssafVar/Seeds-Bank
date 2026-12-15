// A shared cache of short-lived picture links, and the batcher that fills it.
// Links last 60 seconds, the server answers up to 60 ids per call, and a list of
// 300 plants must never fire 300 requests: thumbnails that are on screen ask for
// their link, the asks are collected for 150 ms and sent as one call per project.
// No timers keep links fresh and nothing polls: a link is asked for again only
// when something mounts (or fails) and the one held is about to expire.

export const FRESH_MARGIN_MS = 10000;
export const BATCH_MAX = 60;
export const DEBOUNCE_MS = 150;
export const MAX_IN_FLIGHT = 2;
export const MAX_PER_MINUTE = 30;
export const MAX_FAILURES = 3;
const BACKOFF_MS = 5000;

// One entry per user, project, size and photo: nothing is shared across accounts or projects.
const keyOf = (ctx, size, photoId) => `${ctx.userId}|${ctx.projectId}|${size}|${photoId}`;
const NO_EXPIRY_MS = 30000;

// fetchUrls({ userId, projectId }, photoIds, size) -> Promise<{ items: [{ photoId, url, expiresAt }] }>
export function createPhotoUrlStore({ fetchUrls, now = () => Date.now() }) {
  const cache = new Map(); // key -> entry (a new object on every change)
  const wanted = new Map(); // key -> { ctx, photoId, size, count }
  const inFlight = new Set();
  const failures = new Map(); // key -> { count, retryAt }
  const sent = []; // times of recent batch calls
  const listeners = new Set();
  const missing = new Set();
  let timer = null;
  let pausedUntil = 0;
  let running = 0;
  let version = 0;

  const notify = () => {
    version += 1;
    listeners.forEach((fn) => fn());
  };
  // A missing or unreadable expiry counts as 30 seconds from now.
  const expiryOf = (value) => {
    const ms = typeof value === "number" ? value : Date.parse(value);
    return Number.isFinite(ms) ? ms : now() + NO_EXPIRY_MS;
  };
  const fresh = (entry) => Boolean(entry?.url) && entry.expiresAt - now() > FRESH_MARGIN_MS;

  const schedule = (delay = DEBOUNCE_MS) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delay);
  };

  const store = {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    version: () => version,
    // { status: "ok" | "missing" | "broken", url, expiresAt } or undefined while unknown.
    get: (ctx, size, photoId) => cache.get(keyOf(ctx, size, photoId)),
    // A link that came with a list answer: no request needed for it.
    seed(ctx, size, photoId, url, expiresAt) {
      const entry = { status: "ok", url, expiresAt: expiryOf(expiresAt) };
      const old = cache.get(keyOf(ctx, size, photoId));
      if (old?.url === url) return;
      cache.set(keyOf(ctx, size, photoId), entry);
      notify();
    },
    // A thumbnail came on screen: ask for its link if the held one is stale. Returns the undo.
    register(ctx, photoId, size = "thumb") {
      const key = keyOf(ctx, size, photoId);
      const item = wanted.get(key) ?? { ctx, photoId, size, count: 0 };
      item.count += 1;
      wanted.set(key, item);
      if (!fresh(cache.get(key)) && cache.get(key)?.status !== "broken") schedule();
      return () => {
        const w = wanted.get(key);
        if (!w) return;
        w.count -= 1;
        if (w.count <= 0) wanted.delete(key);
      };
    },
    // The held link failed to load: ask once more, now, for a new one.
    async renew(ctx, photoId, size = "thumb") {
      const key = keyOf(ctx, size, photoId);
      const old = cache.get(key);
      cache.set(key, { ...(old ?? {}), status: "ok", url: old?.url, expiresAt: 0 });
      return store.ensure(ctx, [photoId], size, { force: true });
    },
    // Links for these ids right now, in one call (the viewer's own request). Resolves to the entries.
    async ensure(ctx, photoIds, size = "thumb", { force = false } = {}) {
      const need = [...new Set(photoIds)].filter((id) => force || !fresh(cache.get(keyOf(ctx, size, id))));
      for (let i = 0; i < need.length; i += BATCH_MAX) await load(ctx, need.slice(i, i + BATCH_MAX), size);
      return photoIds.map((id) => cache.get(keyOf(ctx, size, id)));
    },
    // Ids the server did not know about (deleted or foreign), once each.
    takeMissing() {
      const ids = [...missing];
      missing.clear();
      return ids;
    },
    clear() {
      cache.clear();
      wanted.clear();
      failures.clear();
      missing.clear();
      if (timer) clearTimeout(timer);
      timer = null;
      notify();
    },
  };

  async function load(ctx, ids, size) {
    const keys = ids.map((id) => keyOf(ctx, size, id));
    keys.forEach((k) => inFlight.add(k));
    sent.push(now());
    running += 1;
    try {
      const data = await fetchUrls(ctx, ids, size);
      const got = new Set();
      for (const item of data?.items ?? []) {
        got.add(item.photoId);
        cache.set(keyOf(ctx, size, item.photoId), { status: "ok", url: item.url, expiresAt: expiryOf(item.expiresAt) });
        failures.delete(keyOf(ctx, size, item.photoId));
      }
      for (const id of ids) {
        if (!got.has(id)) {
          cache.set(keyOf(ctx, size, id), { status: "missing" });
          missing.add(id);
        }
      }
    } catch (err) {
      const status = err?.response?.status;
      if (status === 429) {
        const header = Number(err.response?.headers?.["retry-after"]);
        pausedUntil = now() + (Number.isFinite(header) && header > 0 ? header * 1000 : 10000);
      } else {
        for (const k of keys) {
          const f = failures.get(k) ?? { count: 0, retryAt: 0 };
          f.count += 1;
          f.retryAt = now() + BACKOFF_MS * f.count;
          failures.set(k, f);
          if (f.count >= MAX_FAILURES) cache.set(k, { status: "broken" });
        }
      }
      if (status !== 429 && !keys.some((k) => cache.get(k)?.status === "broken")) schedule(BACKOFF_MS);
      else if (status === 429) schedule(Math.max(0, pausedUntil - now()));
      throw err;
    } finally {
      keys.forEach((k) => inFlight.delete(k));
      running -= 1;
      notify();
    }
  }

  // Collects what is wanted and not fresh, in batches of up to 60 per project and size.
  function flush() {
    timer = null;
    const t = now();
    if (t < pausedUntil) return schedule(pausedUntil - t);
    while (sent.length && t - sent[0] > 60000) sent.shift();
    const groups = new Map();
    let nextRetry = 0;
    for (const [key, w] of wanted) {
      if (inFlight.has(key) || fresh(cache.get(key))) continue;
      const status = cache.get(key)?.status;
      if (status === "broken" || status === "missing") continue;
      const retryAt = failures.get(key)?.retryAt ?? 0;
      if (retryAt > t) {
        nextRetry = nextRetry ? Math.min(nextRetry, retryAt) : retryAt;
        continue;
      }
      const gk = `${w.ctx.userId}|${w.ctx.projectId}|${w.size}`;
      if (!groups.has(gk)) groups.set(gk, { ctx: w.ctx, size: w.size, ids: [] });
      groups.get(gk).ids.push(w.photoId);
    }
    // Ids still backing off: look again when the first of them is due.
    if (nextRetry) schedule(Math.max(DEBOUNCE_MS, nextRetry - t));
    for (const group of groups.values()) {
      for (let i = 0; i < group.ids.length; i += BATCH_MAX) {
        if (running >= MAX_IN_FLIGHT) return schedule(DEBOUNCE_MS * 2);
        if (sent.length >= MAX_PER_MINUTE) return schedule(Math.max(1000, 60000 - (t - sent[0])));
        load(group.ctx, group.ids.slice(i, i + BATCH_MAX), group.size).catch(() => {});
      }
    }
  }

  return store;
}
