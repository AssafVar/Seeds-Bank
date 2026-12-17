import { dbNameFor, isValidUserId } from "./offlineStorage";

// THE one place that deletes a whole offline database. It exists for one case:
// the server confirmed that this person's account is gone, so nothing in their
// database can ever be sent. It removes only the database named for that user
// id, never lists databases, and is called from nowhere else (offline/noDeletes
// test pins both). Sign-out, a 401, an expired login, "Free space" and the
// 30 day sweep never come here.

const GIVE_UP_MS = 4000;

// -> true when the database is gone (or was never there), false if the browser
// would not let go in time (another tab still has it open).
export function deleteOwnOfflineDatabase(userId, { idb = typeof indexedDB !== "undefined" ? indexedDB : null, wait = GIVE_UP_MS } = {}) {
  if (!idb || !isValidUserId(userId)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), wait);
    try {
      const request = idb.deleteDatabase(dbNameFor(userId));
      request.onsuccess = () => finish(true);
      request.onerror = () => finish(false);
      // blocked: the other connections close on versionchange; success follows.
    } catch (e) {
      finish(false);
    }
  });
}
