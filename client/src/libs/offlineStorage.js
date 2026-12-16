// Pure helpers and error types shared by the offline store (IndexedDB) and its
// in-memory twin used in tests. No IndexedDB access happens at import time.

export const DB_PREFIX = "sb-";
export const DB_VERSION = 1;
// Version stamped on every queue record. A record with a NEWER version is kept
// untouched and counted as "needs update", never deleted or sent.
export const RECORD_VERSION = 1;
export const ITEM_KINDS = ["observation", "photo"];
export const ITEM_STATUSES = ["pending", "sending", "attention"];

// The server makes user ids 22 url-safe characters (not a Guid).
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export const isValidUserId = (userId) => typeof userId === "string" && USER_ID_PATTERN.test(userId);
export const dbNameFor = (userId) => `${DB_PREFIX}${userId}`;

export class OfflineStorageFullError extends Error {
  constructor(message = "This phone is full.") {
    super(message);
    this.name = "OfflineStorageFullError";
  }
}

// IndexedDB is missing, blocked (private window) or failed to open.
export class OfflineUnavailableError extends Error {
  constructor(message = "Offline storage is not available.", options) {
    super(message);
    this.name = "OfflineUnavailableError";
    if (options?.cause) this.cause = options.cause;
  }
}

// The database on this phone was written by a newer version of the app.
export class OfflineFutureVersionError extends Error {
  constructor(message = "Offline data was saved by a newer version of the app.") {
    super(message);
    this.name = "OfflineFutureVersionError";
  }
}

export function isQuotaError(err) {
  if (!err) return false;
  return (
    err.name === "QuotaExceededError" ||
    err.code === 22 ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 1014
  );
}

// "ok" | "needsUpdate" | "corrupt" | "foreign". Only "ok" records are used.
export function classifyItemRecord(record, userId) {
  if (!record || typeof record !== "object" || typeof record.id !== "string" || !record.id) return "corrupt";
  if (record.userId !== userId) return "foreign";
  if (typeof record.v !== "number" || !Number.isInteger(record.v) || record.v < 1) return "corrupt";
  if (record.v > RECORD_VERSION) return "needsUpdate";
  if (!ITEM_KINDS.includes(record.kind)) return "corrupt";
  if (!ITEM_STATUSES.includes(record.status)) return "corrupt";
  if (typeof record.seq !== "number" || !Number.isFinite(record.seq)) return "corrupt";
  return "ok";
}

// Best effort and never blocks; a refusal is ignored. Asked once per user.
const persistenceAsked = new Set();
export async function requestPersistence(userId) {
  if (persistenceAsked.has(userId)) return false;
  persistenceAsked.add(userId);
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return Boolean(await navigator.storage.persist());
    }
  } catch (e) {
    // ignored: persistence is only a hint
  }
  return false;
}

// -> { usage, quota, free } or null when the browser cannot say.
export async function estimate() {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      const { usage = 0, quota = 0 } = await navigator.storage.estimate();
      return { usage, quota, free: Math.max(0, quota - usage) };
    }
  } catch (e) {
    // fall through
  }
  return null;
}

// Opens the store for the user and does a scratch write. Resolves
// { available: true, store } or { available: false, reason }. The caller owns
// the returned store and closes it.
export async function probeStorage(openStore, userId) {
  let store;
  try {
    store = await openStore(userId);
    await store.probe();
    return { available: true, store };
  } catch (err) {
    if (store) store.close();
    const reason = err instanceof OfflineFutureVersionError ? "future" : isQuotaError(err) ? "full" : "unavailable";
    return { available: false, reason };
  }
}

// Test-only: forget which users were already asked about persistence.
export const resetPersistenceMemory = () => persistenceAsked.clear();
