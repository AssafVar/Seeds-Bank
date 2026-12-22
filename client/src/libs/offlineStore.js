import { openDB } from "idb";
import {
  DB_VERSION,
  OfflineFutureVersionError,
  OfflineStorageFullError,
  OfflineUnavailableError,
  RECORD_VERSION,
  classifyItemRecord,
  dbNameFor,
  isQuotaError,
  cleanNotices,
  isValidUserId,
  requestPersistence,
} from "./offlineStorage";

// One IndexedDB database per signed-in user ("sb-{userId}"). The store handed
// back is bound to that user: it never lists users, never opens another
// user's database, and skips (and counts) any record that is not this user's.
// Nothing here ever deletes a database or clears a store.

// Upgrade steps by target version. Never drop a store.
const MIGRATIONS = {
  1(db) {
    db.createObjectStore("meta");
    const queue = db.createObjectStore("queue", { keyPath: "id" });
    queue.createIndex("by-seq", "seq");
    queue.createIndex("by-status", "status");
    db.createObjectStore("blobs", { keyPath: "id" });
    db.createObjectStore("bundles", { keyPath: ["projectId", "populationId"] });
  },
};

function mapWriteError(err) {
  if (isQuotaError(err)) return new OfflineStorageFullError();
  return err;
}

// Aborts the transaction (so nothing from it is kept), then rethrows.
async function abortAndThrow(tx, err) {
  try {
    tx.abort();
  } catch (e) {
    // already finished
  }
  try {
    await tx.done;
  } catch (e) {
    // expected: the abort rejects done
  }
  throw mapWriteError(err);
}

export async function openForUser(userId) {
  if (!isValidUserId(userId)) throw new OfflineUnavailableError("Invalid user id.");
  if (typeof indexedDB === "undefined" || !indexedDB) throw new OfflineUnavailableError();

  let db;
  try {
    db = await openDB(dbNameFor(userId), DB_VERSION, {
      upgrade(database, oldVersion, newVersion, tx) {
        for (let v = oldVersion + 1; v <= newVersion; v += 1) MIGRATIONS[v](database);
        tx.objectStore("meta").put({ version: newVersion, createdAt: new Date().toISOString() }, "schema");
      },
      // Another tab wants to upgrade: let go so it can.
      blocking() {
        db?.close();
      },
      terminated() {
        db = null;
      },
    });
  } catch (err) {
    if (err?.name === "VersionError") throw new OfflineFutureVersionError();
    if (isQuotaError(err)) throw new OfflineStorageFullError();
    throw new OfflineUnavailableError("Offline storage could not be opened.", { cause: err });
  }

  const live = () => {
    if (!db) throw new OfflineUnavailableError("Offline storage is closed.");
    return db;
  };

  // Reads one item and classifies it for this user.
  const readItem = (record) => ({ record, state: classifyItemRecord(record, userId) });

  return {
    userId,

    close() {
      if (db) db.close();
      db = null;
    },

    // Scratch write used to find out whether storage really works.
    async probe() {
      const d = live();
      try {
        await d.put("meta", { at: Date.now() }, "probe");
        await d.delete("meta", "probe");
      } catch (err) {
        throw mapWriteError(err);
      }
    },

    // Item and blob are written in ONE transaction together with the next seq.
    // Returns the stored item. An existing id returns the existing item.
    async addItem(input, blob) {
      const d = live();
      const tx = d.transaction(["queue", "blobs", "meta"], "readwrite");
      try {
        const existing = await tx.objectStore("queue").get(input.id);
        if (existing) {
          const { state } = readItem(existing);
          await tx.done;
          if (state === "ok") return existing;
          throw new Error("An unreadable record already uses this id.");
        }
        const meta = tx.objectStore("meta");
        const seq = ((await meta.get("seq"))?.n ?? 0) + 1;
        const item = {
          attempts: 0,
          ...input,
          v: RECORD_VERSION,
          userId,
          seq,
          status: "pending",
        };
        if (blob) {
          item.blobId = blob.id;
          await tx.objectStore("blobs").put({
            id: blob.id,
            userId,
            bytes: blob.bytes,
            type: blob.type,
            size: blob.bytes.byteLength,
          });
        }
        await tx.objectStore("queue").put(item);
        await meta.put({ n: seq }, "seq");
        await tx.done;
        requestPersistence(userId);
        return item;
      } catch (err) {
        return abortAndThrow(tx, err);
      }
    },

    async getItem(id) {
      const { record, state } = readItem(await live().get("queue", id));
      return state === "ok" ? record : null;
    },

    // -> { items (ordered by seq), needsUpdate, corrupt } for this user only.
    async getItems({ status, kind } = {}) {
      const all = await live().getAll("queue");
      const items = [];
      let needsUpdate = 0;
      let corrupt = 0;
      all.forEach((record) => {
        const state = classifyItemRecord(record, userId);
        if (state === "ok") {
          if ((!status || record.status === status) && (!kind || record.kind === kind)) items.push(record);
        } else if (state === "needsUpdate") needsUpdate += 1;
        else corrupt += 1; // corrupt or foreign
      });
      items.sort((x, y) => x.seq - y.seq);
      return { items, needsUpdate, corrupt };
    },

    // Read-modify-write in one transaction. Identity fields cannot change.
    // Returns the updated item, or null when there is no usable item with that id.
    async updateItem(id, patch) {
      const d = live();
      const tx = d.transaction("queue", "readwrite");
      try {
        const store = tx.objectStore("queue");
        const record = await store.get(id);
        if (classifyItemRecord(record, userId) !== "ok") {
          await tx.done;
          return null;
        }
        const next = { ...record, ...patch, id: record.id, userId, v: record.v, seq: record.seq, kind: record.kind };
        await store.put(next);
        await tx.done;
        return next;
      } catch (err) {
        return abortAndThrow(tx, err);
      }
    },

    // Deletes the item and its blob. Only this user's readable items. With
    // `onlyStatus` the delete happens only if the item still has that status when
    // the transaction reads it (so a cancel cannot hit an item that just started sending).
    async removeItem(id, { onlyStatus } = {}) {
      const d = live();
      const tx = d.transaction(["queue", "blobs"], "readwrite");
      try {
        const record = await tx.objectStore("queue").get(id);
        if (classifyItemRecord(record, userId) !== "ok" || (onlyStatus && record.status !== onlyStatus)) {
          await tx.done;
          return false;
        }
        await tx.objectStore("queue").delete(id);
        if (record.blobId) {
          const blob = await tx.objectStore("blobs").get(record.blobId);
          if (blob?.userId === userId) await tx.objectStore("blobs").delete(record.blobId);
        }
        await tx.done;
        return true;
      } catch (err) {
        return abortAndThrow(tx, err);
      }
    },

    async getBlob(id) {
      const blob = await live().get("blobs", id);
      return blob && blob.userId === userId ? blob : null;
    },

    // Single-sender lease in the meta store (fallback when Web Locks are missing).
    async tryLease(owner, ttlMs, now = Date.now()) {
      const d = live();
      const tx = d.transaction("meta", "readwrite");
      try {
        const meta = tx.objectStore("meta");
        const current = await meta.get("lease");
        if (current && current.owner !== owner && current.until > now) {
          await tx.done;
          return false;
        }
        await meta.put({ owner, until: now + ttlMs }, "lease");
        await tx.done;
        return true;
      } catch (err) {
        return abortAndThrow(tx, err);
      }
    },

    async releaseLease(owner) {
      const d = live();
      const tx = d.transaction("meta", "readwrite");
      const meta = tx.objectStore("meta");
      const current = await meta.get("lease");
      if (current?.owner === owner) await meta.delete("lease");
      await tx.done;
    },

    // ---- Offline bundles (PR 7 fills these; PR 6 ships store + helpers only) ----
    async putBundle({ projectId, populationId, serverTime, data, summary = null }) {
      const d = live();
      const now = new Date().toISOString();
      const record = {
        userId,
        projectId,
        populationId,
        savedAt: now,
        serverTime,
        lastUsedAt: now,
        approxBytes: JSON.stringify(data ?? null).length,
        // Small display copy for lists (names, counts, trait list), so a list never has to load the plants.
        summary,
        data,
      };
      try {
        await d.put("bundles", record);
      } catch (err) {
        throw mapWriteError(err);
      }
      requestPersistence(userId);
      return record;
    },

    async getBundle(projectId, populationId) {
      const record = await live().get("bundles", [projectId, populationId]);
      return record && record.userId === userId ? record : null;
    },

    async touchBundle(projectId, populationId) {
      const d = live();
      const tx = d.transaction("bundles", "readwrite");
      const store = tx.objectStore("bundles");
      const record = await store.get([projectId, populationId]);
      if (record && record.userId === userId) {
        record.lastUsedAt = new Date().toISOString();
        await store.put(record);
      }
      await tx.done;
    },

    async deleteBundle(projectId, populationId) {
      const d = live();
      const tx = d.transaction("bundles", "readwrite");
      const store = tx.objectStore("bundles");
      const record = await store.get([projectId, populationId]);
      if (record && record.userId === userId) await store.delete([projectId, populationId]);
      await tx.done;
    },

    // Prepared populations of this user, without their data: for lists and the sweep.
    async listBundles() {
      const all = await live().getAll("bundles");
      return all
        .filter((b) => b?.userId === userId)
        .map(({ projectId, populationId, savedAt, serverTime, lastUsedAt, approxBytes, summary }) => ({
          projectId,
          populationId,
          savedAt,
          serverTime,
          lastUsedAt,
          approxBytes,
          summary: summary ?? null,
        }));
    },

    // Notices for copies the 30 day sweep removed ("{name} was removed from this phone..."),
    // kept in this user's own meta so they survive a reload until the person taps Got it.
    // Meta only: they never count as offline data and are never read for another user.
    async getRemovalNotices() {
      const record = await live().get("meta", "removalNotices");
      return cleanNotices(record?.items);
    },

    async addRemovalNotices(notices) {
      const d = live();
      const tx = d.transaction("meta", "readwrite");
      try {
        const meta = tx.objectStore("meta");
        const current = cleanNotices((await meta.get("removalNotices"))?.items);
        const keys = new Set(notices.map((n) => n.key));
        const next = cleanNotices([...current.filter((n) => !keys.has(n.key)), ...notices]);
        await meta.put({ items: next }, "removalNotices");
        await tx.done;
        return next;
      } catch (err) {
        return abortAndThrow(tx, err);
      }
    },

    async dismissRemovalNotice(key) {
      const d = live();
      const tx = d.transaction("meta", "readwrite");
      try {
        const meta = tx.objectStore("meta");
        const next = cleanNotices((await meta.get("removalNotices"))?.items).filter((n) => n.key !== key);
        await meta.put({ items: next }, "removalNotices");
        await tx.done;
        return next;
      } catch (err) {
        return abortAndThrow(tx, err);
      }
    },

    // True when this user has real records: queue items (any state), blobs or
    // bundles. The meta keys (probe, schema, seq, lease) and an empty database
    // do not count, so a freshly probed database is "no data".
    async hasData() {
      const d = live();
      const [queue, blobs, bundles] = await Promise.all([d.getAll("queue"), d.getAll("blobs"), d.getAll("bundles")]);
      return [...queue, ...blobs, ...bundles].some((r) => r?.userId === userId);
    },

    // -> { items, blobBytes, bundleBytes } for this user.
    async usage() {
      const d = live();
      const blobs = (await d.getAll("blobs")).filter((b) => b?.userId === userId);
      const bundles = (await d.getAll("bundles")).filter((b) => b?.userId === userId);
      return {
        items: (await this.getItems()).items.length,
        blobBytes: blobs.reduce((n, b) => n + (b.size || 0), 0),
        bundleBytes: bundles.reduce((n, b) => n + (b.approxBytes || 0), 0),
      };
    },
  };
}
