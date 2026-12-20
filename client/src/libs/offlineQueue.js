import { OfflineUnavailableError } from "./offlineStorage";
import { newClientId } from "./clientId";
import { describeUploadError } from "./photos";

// The offline queue: pure logic over an injected store (libs/offlineStore.js or
// the in-memory twin). It has no idb import and no network code. The sync loop
// (libs/syncLoop.js) and the provider (components/offline/OfflineDataProvider)
// drive it; this file stays free of timers and React.
//
// Rules it keeps: an item is dropped only after the server gave a result for
// it; a failed send is "keep and retry", never an error that discards; nothing
// is discarded except by an explicit discard() of an item that needs attention.

export const MAX_BATCH_ITEMS = 100;
export const MAX_BATCH_BYTES = 100 * 1024; // server cap is 128 KB
export const BACKOFF_BASE_MS = 5000;
export const BACKOFF_MAX_MS = 5 * 60 * 1000;
export const SENDING_LEASE_MS = 60 * 1000;
export const SENDER_LEASE_MS = 30 * 1000;

export class OfflineNoUserError extends Error {
  constructor(message = "Nobody is signed in.") {
    super(message);
    this.name = "OfflineNoUserError";
  }
}

// min(5 s * 2^attempts, 5 min) plus up to 20% jitter (random() in [0, 1)).
export function backoffDelay(attempts, random = Math.random) {
  const base = Math.min(BACKOFF_BASE_MS * 2 ** Math.max(0, attempts), BACKOFF_MAX_MS);
  return Math.round(base + base * 0.2 * random());
}

function retryAfterMs(error) {
  const headers = error?.response?.headers;
  const raw = headers?.["retry-after"] ?? headers?.["Retry-After"];
  const seconds = Number(raw);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 300) * 1000 : null;
}

// What to do with every item of a request that failed as a whole.
// -> { action: "retry" | "needsSignIn" | "split" | "attention", retryAfterMs?, code?, message? }
export function classifyOutcome(error) {
  const status = error?.response?.status;
  if (!status) return { action: "retry" }; // network error, no response, timeout
  if (status === 401) return { action: "needsSignIn", reason: "unauthorized" };
  // 403 on the project route means the route's userId is not the caller: a wrong or
  // stale session, not a verdict on the data. Park everything, change nothing.
  if (status === 403) return { action: "needsSignIn", reason: "forbidden" };
  if (status === 408 || status === 429) return { action: "retry", retryAfterMs: retryAfterMs(error) };
  if (status >= 500) return { action: "retry", retryAfterMs: retryAfterMs(error) };
  if (status === 400 || status === 413) return { action: "split" };
  if (status === 404) {
    return { action: "attention", code: "project_unavailable", message: "This project is no longer available." };
  }
  return { action: "attention", code: `http_${status}`, message: "The server did not accept this item." };
}

// Per-item result inside a 200 envelope, as the server sends it
// (SyncObservationResult): { clientId, status: "created" | "replayed" | "rejected",
// code?, field?, message?, clamped?, sameDayCount?, observation? }.
// The extra fields are kept for the screens that use them (the "2 values" notice,
// the clock-moved note); nothing is mapped away.
export function classifyItemResult(result) {
  const extras = {
    field: result?.field ?? null,
    clamped: result?.clamped ?? null,
    sameDayCount: result?.sameDayCount ?? null,
    observation: result?.observation ?? null,
  };
  if (result?.status === "created" || result?.status === "replayed") return { action: "sent", status: result.status, ...extras };
  if (result?.status === "rejected") {
    return { action: "attention", code: result.code ?? "rejected", message: result.message ?? "The server rejected this value.", ...extras };
  }
  return { action: "attention", code: "unknown_outcome", message: "The server gave an answer this version does not understand.", ...extras };
}

// The server writes Guids lower-case; the phone may hold them in any case.
const sameId = (id) => String(id ?? "").toLowerCase();

// Photo uploads reuse the existing error table.
export function classifyPhotoOutcome(error, attempt = 0) {
  const info = describeUploadError(error, attempt);
  if (info.retry) return { action: "retry", retryAfterMs: info.delayMs };
  return { action: "attention", code: info.key, message: info.exhausted };
}

// Splits pending items (already in seq order) into batches. The sync route is per
// project, so items are grouped by projectId first (seq order kept inside a group);
// each group is then split into batches of at most MAX_BATCH_ITEMS items and
// MAX_BATCH_BYTES of JSON. A single oversized item still forms its own batch (the
// server will answer 413 and it goes to attention). A batch never mixes projects.
export function buildBatches(items, { maxItems = MAX_BATCH_ITEMS, maxBytes = MAX_BATCH_BYTES } = {}) {
  const groups = new Map();
  items.forEach((item) => {
    if (!groups.has(item.projectId)) groups.set(item.projectId, []);
    groups.get(item.projectId).push(item);
  });
  const batches = [];
  groups.forEach((group) => {
    let current = [];
    let bytes = 0;
    group.forEach((item) => {
      const size = JSON.stringify(item.payload ?? null).length + 64;
      if (current.length && (current.length >= maxItems || bytes + size > maxBytes)) {
        batches.push(current);
        current = [];
        bytes = 0;
      }
      current.push(item);
      bytes += size;
    });
    if (current.length) batches.push(current);
  });
  return batches;
}

// What the screens show about a sent item, copied from the item itself.
const snapshotOf = (item) => ({
  plantId: item.plantId ?? null,
  projectId: item.projectId ?? null,
  plantTag: item.plantTag ?? null,
  traitName: item.traitName ?? null,
  valueText: item.valueText ?? null,
  observedOn: item.payload?.observedOn ?? null,
  createdAt: item.createdAt ?? null,
});

const PING_KEY = "sb-offline-ping";

export function createOfflineQueue({
  store,
  getUserId,
  now = () => Date.now(),
  random = Math.random,
  newId = newClientId,
  senders = {},
  locks = typeof navigator !== "undefined" ? navigator.locks : undefined,
  createChannel = (name) => (typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(name) : null),
  storageTarget = typeof window !== "undefined" ? window : null,
  ownerId = newId(),
} = {}) {
  const emptyCounts = { pending: 0, sending: 0, attention: 0, needsUpdate: 0, corrupt: 0, total: 0 };
  let snapshot = emptyCounts;
  const listeners = new Set();
  const resultListeners = new Set();
  const isoNow = () => new Date(now()).toISOString();

  // Every operation checks that the signed-in user is the one this store belongs to.
  const guard = () => {
    const userId = getUserId();
    if (!userId) throw new OfflineNoUserError();
    if (store.userId !== userId) throw new OfflineUnavailableError("Offline storage belongs to another user.");
    return userId;
  };

  async function computeCounts() {
    const { items, needsUpdate, corrupt } = await store.getItems();
    const counts = { ...emptyCounts, needsUpdate, corrupt };
    items.forEach((i) => {
      counts[i.status] += 1;
    });
    counts.total = counts.pending + counts.sending + counts.attention;
    return counts;
  }

  async function refresh() {
    try {
      guard();
      const next = await computeCounts();
      if (JSON.stringify(next) !== JSON.stringify(snapshot)) {
        snapshot = next;
        listeners.forEach((l) => l());
      }
    } catch (e) {
      // closed or switched user: keep the last snapshot
    }
  }

  const userForChannel = getUserId() && store.userId === getUserId() ? store.userId : null;
  const channel = userForChannel ? createChannel(`sb-offline-${userForChannel}`) : null;
  if (channel) channel.onmessage = () => refresh();
  const onStorage = (e) => {
    if (!channel && e.key === PING_KEY) refresh();
  };
  storageTarget?.addEventListener?.("storage", onStorage);

  const announce = async () => {
    await refresh();
    if (channel) channel.postMessage({ type: "changed" });
    else {
      try {
        localStorage.setItem(PING_KEY, String(now())); // a timestamp only, nothing personal
      } catch (e) {
        // no storage: other tabs refresh on their next action
      }
    }
  };

  async function mutate(id, patch) {
    guard();
    const item = await store.updateItem(id, patch);
    await announce();
    return item;
  }

  // ---- Reads ----
  const list = async (filter) => {
    guard();
    return (await store.getItems(filter)).items;
  };
  const counts = async () => {
    guard();
    return computeCounts();
  };

  // ---- Mutations ----
  // Phone first: the caller saves here, the session moves on, the loop sends.
  // `valueText` is the value as the person saw it ("4", "Yes", "12.5 cm"); it and
  // the tag and trait name are display copies for the sheet, never sent.
  async function enqueue({ kind, projectId, plantId, payload, blob, id, traitName, plantTag, valueText }) {
    guard();
    const itemId = id ?? newId();
    // Throws OfflineStorageFullError / OfflineUnavailableError; the queue is untouched then.
    const item = await store.addItem(
      { id: itemId, kind, projectId, plantId, payload, createdAt: isoNow(), traitName, plantTag, valueText },
      blob ? { id: itemId, bytes: blob.bytes, type: blob.type } : undefined
    );
    await announce();
    return item;
  }

  async function markSent(id) {
    guard();
    const removed = await store.removeItem(id);
    await announce();
    return removed;
  }
  const markAttention = (id, { code, message }) =>
    mutate(id, { status: "attention", lastError: { code, message, at: isoNow() }, lockedUntil: null, nextTryAt: null });
  const requeue = (id) => mutate(id, { status: "pending", lastError: null, nextTryAt: null, lockedUntil: null, attempts: 0 });
  const release = (id, { retryAt = null } = {}) => mutate(id, { status: "pending", lockedUntil: null, nextTryAt: retryAt });

  // A photo keeps its photoId and trait link in its payload; both can change once (id taken, trait gone).
  async function updatePhotoPayload(id, patch) {
    guard();
    const item = await store.getItem(id);
    if (!item || item.kind !== "photo") return null;
    return mutate(id, { payload: { ...(item.payload ?? {}), ...patch } });
  }

  // Explicit and only for items that need attention. Never automatic.
  async function discard(id) {
    guard();
    const removed = await store.removeItem(id, { onlyStatus: "attention" });
    if (removed) await announce();
    return removed;
  }

  // Takes back a value the person just tapped, only while it still waits. The
  // status check happens inside the delete itself, so an item the loop just
  // started sending is never removed. -> { cancelled } or { cancelled: false, reason }.
  async function cancel(id) {
    guard();
    const item = await store.getItem(id);
    if (!item) return { cancelled: false, reason: "missing" };
    if (item.kind !== "observation") return { cancelled: false, reason: "not-a-value" };
    if (item.status !== "pending") return { cancelled: false, reason: item.status };
    const removed = await store.removeItem(id, { onlyStatus: "pending" });
    if (!removed) return { cancelled: false, reason: "sending" };
    await announce();
    return { cancelled: true };
  }

  // When the earliest waiting retry is due (ms since epoch), or null.
  async function nextDueAt() {
    guard();
    const due = (await store.getItems({ status: "pending" })).items.map((i) => i.nextTryAt).filter(Boolean);
    return due.length ? Math.min(...due) : null;
  }

  // Called once per item the moment its outcome is known (sent or needs attention).
  function onResult(listener) {
    resultListeners.add(listener);
    return () => resultListeners.delete(listener);
  }
  function emitResult(item, decision) {
    const entry = { id: item.id, ...snapshotOf(item), ...decision };
    resultListeners.forEach((l) => {
      try {
        l(entry);
      } catch (e) {
        // a screen's handler must never break sending
      }
    });
    return entry;
  }

  // Items stuck in "sending" past their lease (a crash or closed tab) go back to pending.
  async function recoverExpired() {
    guard();
    const sending = (await store.getItems({ status: "sending" })).items;
    let n = 0;
    for (const item of sending) {
      if (!item.lockedUntil || item.lockedUntil <= now()) {
        await store.updateItem(item.id, { status: "pending", lockedUntil: null });
        n += 1;
      }
    }
    if (n) await announce();
    return n;
  }

  // Only one tab sends for this user: Web Locks if present, else a lease row.
  async function withSenderLock(fn) {
    const userId = guard();
    if (locks?.request) {
      return locks.request(`sb-sync-${userId}`, { ifAvailable: true }, async (lock) => (lock ? fn() : { skipped: "locked" }));
    }
    if (!(await store.tryLease(ownerId, SENDER_LEASE_MS, now()))) return { skipped: "locked" };
    try {
      return await fn();
    } finally {
      await store.releaseLease(ownerId);
    }
  }

  // Applies a failure to a set of items. Returns the number of items that went to attention.
  async function applyFailure(batch, decision, summary) {
    if (decision.action === "needsSignIn") {
      for (const item of batch) await store.updateItem(item.id, { status: "pending", lockedUntil: null });
      summary.needsSignIn = true;
      summary.signInReason = decision.reason ?? "unauthorized";
      return;
    }
    if (decision.action === "attention") {
      for (const item of batch) {
        await store.updateItem(item.id, {
          status: "attention",
          lockedUntil: null,
          nextTryAt: null,
          lastError: { code: decision.code, message: decision.message, field: decision.field ?? null, at: isoNow() },
        });
      }
      summary.attention += batch.length;
      return;
    }
    // retry
    for (const item of batch) {
      const attempts = (item.attempts ?? 0) + 1;
      const delay = decision.retryAfterMs ?? backoffDelay(attempts - 1, random);
      await store.updateItem(item.id, { status: "pending", lockedUntil: null, attempts, nextTryAt: now() + delay });
    }
    summary.retried += batch.length;
  }

  async function sendBatch(batch, sender, summary) {
    if (summary.needsSignIn) return;
    const userId = guard();
    const lockedUntil = now() + SENDING_LEASE_MS;
    for (const item of batch) await store.updateItem(item.id, { status: "sending", lockedUntil });

    let response;
    try {
      response = await sender(batch);
    } catch (error) {
      // Never apply an answer to a different signed-in user.
      if (getUserId() !== userId) {
        summary.aborted = true;
        return;
      }
      const decision = classifyOutcome(error);
      if (decision.action === "split") {
        if (batch.length > 1) {
          const mid = Math.ceil(batch.length / 2);
          await sendBatch(batch.slice(0, mid), sender, summary);
          await sendBatch(batch.slice(mid), sender, summary);
        } else {
          await applyFailure(batch, { action: "attention", code: "invalid_input", message: "The server could not accept this value." }, summary);
        }
        return;
      }
      await applyFailure(batch, decision, summary);
      if (decision.action === "attention") batch.forEach((item) => summary.results.push(emitResult(item, decision)));
      return;
    }
    if (getUserId() !== userId) {
      summary.aborted = true;
      return;
    }
    const byId = new Map((response?.results ?? []).map((r) => [sameId(r?.clientId), r]));
    for (const item of batch) {
      const result = byId.get(sameId(item.id));
      if (!result) {
        // No answer for this item: keep it and try again later.
        await applyFailure([item], { action: "retry" }, summary);
        continue;
      }
      const decision = classifyItemResult(result);
      summary.results.push(emitResult(item, decision));
      if (decision.action === "sent") {
        await store.removeItem(item.id);
        summary.sent += 1;
      } else {
        await applyFailure([item], decision, summary);
      }
    }
  }

  // One pass over the observation lane: no loop, no timers (libs/syncLoop.js calls it).
  // `sender(batch)` resolves the server's { results: [{ clientId, status, ... }] }.
  async function processOnce(sender = senders.observation) {
    guard();
    const summary = { sent: 0, attention: 0, retried: 0, needsSignIn: false, signInReason: null, aborted: false, skipped: null, results: [] };
    if (!sender) return { ...summary, skipped: "no-sender" };
    const outcome = await withSenderLock(async () => {
      await recoverExpired();
      const due = (await store.getItems({ kind: "observation", status: "pending" })).items.filter(
        (i) => !i.nextTryAt || i.nextTryAt <= now()
      );
      for (const batch of buildBatches(due)) {
        await sendBatch(batch, sender, summary);
        if (summary.needsSignIn || summary.aborted) break;
      }
      return null;
    });
    await announce();
    return outcome?.skipped ? { ...summary, skipped: outcome.skipped } : summary;
  }

  // "Send now" and coming back online forget the waiting time.
  async function resetBackoff() {
    guard();
    const pending = (await store.getItems({ status: "pending" })).items.filter((i) => i.nextTryAt);
    for (const item of pending) await store.updateItem(item.id, { nextTryAt: null });
  }

  return {
    enqueue,
    list,
    counts,
    refresh,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    markSent,
    markAttention,
    requeue,
    release,
    updatePhotoPayload,
    discard,
    cancel,
    nextDueAt,
    onResult,
    recoverExpired,
    resetBackoff,
    processOnce,
    close() {
      storageTarget?.removeEventListener?.("storage", onStorage);
      if (channel) channel.close();
      listeners.clear();
      resultListeners.clear();
    },
  };
}
