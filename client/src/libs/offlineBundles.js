import { estimate as estimateStorage, isQuotaError } from "./offlineStorage";
import { tappedTime } from "./syncState";

// "Make available offline": one prepared population is one record ("bundle") in
// the signed-in user's own store. Everything here takes the store it is given,
// which is bound to one user, so another account's bundles are never read.
//
// Rules (security addendum 7, 19, 20; plan F6, F8):
//  - all pages are fetched first, then ONE atomic put: a failing page 2 saves nothing;
//  - the answer is checked (same project, same population, plausible shape, at most
//    MAX_PAGES pages / MAX_PLANTS plants) before anything is stored;
//  - the user is re-checked before the put (a user switch mid-download drops the data);
//  - under MIN_FREE_BYTES free space the download does not even start;
//  - the 30 day sweep removes bundles only, skips one that still has waiting values for its
//    plants, and never touches queue items or blobs. Nothing here deletes a database.

export const MIN_FREE_BYTES = 50 * 1024 * 1024;
export const BUNDLE_PAGE_SIZE = 500;
export const MAX_BUNDLE_PAGES = 20;
export const MAX_BUNDLE_PLANTS = 10000;
export const SWEEP_DAYS = 30;
export const EXPIRING_DAYS = 7;
export const STALE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// kind: "nospace" | "noaccess" | "signin" | "invalid" | "cancelled" | "failed"
export class BundlePrepareError extends Error {
  constructor(kind, message = "Could not prepare this population.") {
    super(message);
    this.name = "BundlePrepareError";
    this.kind = kind;
  }
}

export const bundleKey = (projectId, populationId) => `${projectId}:${populationId}`;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Throws BundlePrepareError("invalid") unless the page is what was asked for.
export function validatePage(res, { projectId, populationId }) {
  const bad = () => new BundlePrepareError("invalid", "The server sent data this app cannot use.");
  if (!isObject(res) || !isObject(res.population) || !isObject(res.plants) || !Array.isArray(res.plants.items) || !Array.isArray(res.traits)) throw bad();
  if (String(res.projectId) !== String(projectId)) throw bad();
  if (Number(res.population.id) !== Number(populationId)) throw bad();
  const total = res.plants.totalCount;
  if (!Number.isInteger(total) || total < 0 || total > MAX_BUNDLE_PLANTS) throw bad();
  if (!res.plants.items.every((p) => isObject(p) && typeof p.plantId === "string" && p.plantId && typeof p.tag === "string")) throw bad();
  return res;
}

export function mapFetchError(err) {
  if (err instanceof BundlePrepareError) return err;
  if (err?.name === "OfflineStorageFullError" || isQuotaError(err)) return new BundlePrepareError("nospace", "Not enough space on this phone.");
  const status = err?.response?.status;
  if (status === 403 || status === 404) return new BundlePrepareError("noaccess", "You do not have access to this project.");
  if (status === 401) return new BundlePrepareError("signin", "Sign in again to prepare this population.");
  return new BundlePrepareError("failed");
}

const MAX_LISTED_POPULATIONS = 200;
export function cleanPopulations(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && Number.isInteger(Number(p.id)))
    .slice(0, MAX_LISTED_POPULATIONS)
    .map((p) => ({ id: Number(p.id), name: String(p.name ?? "").slice(0, 200), label: String(p.label ?? "").slice(0, 100), lineName: String(p.lineName ?? "").slice(0, 200), plantCount: Number(p.plantCount) || 0 }));
}

// Fetches every page, validates, and writes ONE record. `fetchPage(page)` returns
// the server's bundle page. `shouldStop()` is polled between pages (Cancel, a user
// switch). Resolves the stored record's summary. Throws BundlePrepareError.
export async function prepareBundle({ store, getUserId, projectId, populationId, fetchPage, names = {}, onProgress = () => {}, shouldStop = () => false, estimateFn = estimateStorage }) {
  const userId = store.userId;
  const space = await estimateFn();
  if (space && space.free < MIN_FREE_BYTES) throw new BundlePrepareError("nospace", "Not enough space on this phone.");

  let first = null;
  const plants = [];
  let totalPages = 1;
  for (let page = 1; page <= totalPages; page += 1) {
    if (shouldStop() || getUserId() !== userId) throw new BundlePrepareError("cancelled");
    let res;
    try {
      res = await fetchPage(page);
    } catch (err) {
      throw mapFetchError(err);
    }
    validatePage(res, { projectId, populationId });
    if (!first) {
      first = res;
      totalPages = Math.max(1, Number(res.plants.totalPages) || Math.ceil(res.plants.totalCount / BUNDLE_PAGE_SIZE) || 1);
      if (totalPages > MAX_BUNDLE_PAGES) throw new BundlePrepareError("invalid", "This population is too large to use offline.");
    }
    plants.push(...res.plants.items);
    if (plants.length > MAX_BUNDLE_PLANTS) throw new BundlePrepareError("invalid", "This population is too large to use offline.");
    onProgress(Math.min(plants.length, first.plants.totalCount), first.plants.totalCount);
  }

  if (shouldStop() || getUserId() !== userId) throw new BundlePrepareError("cancelled");
  const population = { id: first.population.id, label: first.population.label, name: first.population.name };
  const summary = {
    populationName: names.populationName || population.name || population.label,
    populationLabel: population.label ?? "",
    lineName: names.lineName ?? "",
    projectName: names.projectName ?? "",
    plantCount: plants.length,
    traitCount: first.traits.length,
    traits: first.traits,
    // The project's populations (ids and names only), so a cold offline start can list the ones not prepared.
    populations: cleanPopulations(names.populations),
  };
  try {
    return await store.putBundle({
      projectId,
      populationId: Number(populationId),
      serverTime: first.serverTime,
      summary,
      data: { population, traits: first.traits, plants, lineName: summary.lineName, projectName: summary.projectName },
    });
  } catch (err) {
    throw mapFetchError(err);
  }
}

// Removes prepared populations unused for `days`. Skips one that still has a waiting
// value or photo for its plants (kept readable for the attention list). Returns the
// removed list entries. Queue items and blobs are never touched.
export async function sweepBundles({ store, now = Date.now(), days = SWEEP_DAYS }) {
  const list = await store.listBundles();
  const cutoff = now - days * DAY_MS;
  const old = list.filter((b) => {
    const t = Date.parse(b.lastUsedAt);
    return Number.isFinite(t) && t < cutoff;
  });
  if (old.length === 0) return [];
  const { items } = await store.getItems();
  const removed = [];
  for (const entry of old) {
    // Any waiting item of the same project keeps the copy, so the attention list keeps readable names.
    if (items.some((i) => i.projectId === entry.projectId)) continue;
    await store.deleteBundle(entry.projectId, entry.populationId);
    removed.push(entry);
  }
  return removed;
}

// ---- Times and states for the cards ----

export const daysSince = (iso, now = Date.now()) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY_MS)) : 0;
};

export const savedText = (iso, now = new Date()) => `Saved ${tappedTime(iso, now)}`;

export function removeOnText(lastUsedAt, days = SWEEP_DAYS) {
  const t = Date.parse(lastUsedAt);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t + days * DAY_MS);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

// What a ready copy looks like today: saved text, whether it is about to be removed, whether it is old.
export function readyInfo(entry, { now = Date.now(), online = true } = {}) {
  const idle = daysSince(entry.lastUsedAt, now);
  const age = daysSince(entry.savedAt, now);
  return {
    saved: savedText(entry.savedAt, new Date(now)),
    savedAtText: tappedTime(entry.savedAt, new Date(now)),
    expiring: SWEEP_DAYS - idle <= EXPIRING_DAYS,
    removeOn: removeOnText(entry.lastUsedAt),
    stale: online && age > STALE_DAYS,
    age,
  };
}

export const displayName = (entry) => entry.summary?.populationName || `Population ${entry.populationId}`;

// ---- The manager: bundles + preparations in flight, observable ----

const EMPTY = Object.freeze({ loaded: false, list: Object.freeze([]), jobs: Object.freeze({}), notices: Object.freeze([]) });
export const EMPTY_BUNDLES = EMPTY;

// One per signed-in user (the offline data provider makes it with that user's store).
// Preparing continues when the person leaves the page; the state lives here.
export function createBundleManager({ store, getUserId, fetchPage, announce = () => {}, estimateFn = estimateStorage, now = () => Date.now() }) {
  let snapshot = EMPTY;
  let closed = false;
  const listeners = new Set();
  const cancelled = new Set();
  const emit = (next) => {
    snapshot = { ...snapshot, ...next };
    listeners.forEach((l) => l());
  };
  const setJob = (key, job) => {
    const jobs = { ...snapshot.jobs };
    if (job) jobs[key] = job;
    else delete jobs[key];
    emit({ jobs });
  };

  async function refresh() {
    if (closed) return;
    const list = await store.listBundles();
    // The "removed after 30 days" notices live in the user's own store, so they survive a reload.
    const notices = await store.getRemovalNotices().catch(() => []);
    if (!closed) emit({ loaded: true, list, notices });
  }

  return {
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getSnapshot: () => snapshot,
    refresh,
    forProject: (projectId) => snapshot.list.filter((b) => b.projectId === projectId),
    find: (projectId, populationId) => snapshot.list.find((b) => b.projectId === projectId && b.populationId === Number(populationId)) ?? null,

    // Resolves { ok: true } or { ok: false, kind }.
    async prepare({ projectId, populationId, names }) {
      const key = bundleKey(projectId, Number(populationId));
      if (closed || snapshot.jobs[key]?.status === "preparing") return { ok: false, kind: "busy" };
      const name = names?.populationName ?? "this population";
      cancelled.delete(key);
      setJob(key, { status: "preparing", done: 0, total: 0 });
      announce(`Preparing ${name}.`);
      try {
        await prepareBundle({
          store,
          getUserId,
          projectId,
          populationId,
          names,
          estimateFn,
          fetchPage: (page) => fetchPage(projectId, populationId, page),
          shouldStop: () => closed || cancelled.has(key),
          onProgress: (done, total) => setJob(key, { status: "preparing", done, total }),
        });
        setJob(key, null);
        // Prepared again: the earlier "removed" notice is no longer true.
        await store.dismissRemovalNotice(key).catch(() => {});
        await refresh();
        announce(`${name} is ready offline.`);
        return { ok: true };
      } catch (err) {
        const e = mapFetchError(err);
        if (e.kind === "cancelled") {
          setJob(key, null);
          return { ok: false, kind: "cancelled" };
        }
        setJob(key, { status: "failed", kind: e.kind });
        announce(`Could not prepare ${name}.`);
        return { ok: false, kind: e.kind };
      }
    },

    cancel(projectId, populationId) {
      cancelled.add(bundleKey(projectId, Number(populationId)));
    },

    clearJob(projectId, populationId) {
      setJob(bundleKey(projectId, Number(populationId)), null);
    },

    async remove(projectId, populationId) {
      const entry = snapshot.list.find((b) => b.projectId === projectId && b.populationId === Number(populationId));
      await store.deleteBundle(projectId, Number(populationId));
      await refresh();
      announce(`${entry ? displayName(entry) : "This population"} was removed from this phone.`);
    },

    getBundle: (projectId, populationId) => store.getBundle(projectId, Number(populationId)),

    // Opening a copy in Score setup or a session counts as using it.
    async touch(projectId, populationId) {
      await store.touchBundle(projectId, Number(populationId));
      await refresh();
    },

    // Removes every prepared copy of this user (Account: "Remove all from this phone"). Bundles only:
    // waiting values and photos (queue items and their blobs) are never touched. Resolves the count removed.
    // One failed delete does not stop the others; it throws at the end if any failed.
    async removeAll() {
      if (closed) return 0;
      const list = await store.listBundles();
      const results = await Promise.allSettled(list.map((entry) => store.deleteBundle(entry.projectId, entry.populationId)));
      const removed = results.filter((r) => r.status === "fulfilled").length;
      await refresh().catch(() => {});
      if (removed > 0) announce(removed === 1 ? "1 population was removed from this phone." : `${removed} populations were removed from this phone.`);
      if (removed < list.length) throw new Error("Could not remove every copy.");
      return removed;
    },

    // Start-up sweep. Each removal is kept as one notice in the user's own store until Got it.
    async sweep() {
      const removed = await sweepBundles({ store, now: now() });
      if (removed.length) {
        await store.addRemovalNotices(removed.map((e) => ({ key: bundleKey(e.projectId, e.populationId), projectId: e.projectId, name: displayName(e) })));
      }
      await refresh();
      return removed;
    },

    async dismissNotice(key) {
      emit({ notices: snapshot.notices.filter((n) => n.key !== key) });
      try {
        await store.dismissRemovalNotice(key);
      } catch (e) {
        // the notice comes back next visit; nothing else is affected
      }
    },

    close() {
      closed = true;
      listeners.clear();
    },
  };
}
