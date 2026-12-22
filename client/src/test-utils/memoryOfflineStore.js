import {
  OfflineStorageFullError,
  cleanNotices,
  OfflineUnavailableError,
  RECORD_VERSION,
  classifyItemRecord,
  isValidUserId,
} from "../libs/offlineStorage";

// In-memory twin of libs/offlineStore.js for queue tests. Same API, same
// per-user isolation rules, same atomicity (writes are staged, then committed).
// `backend` plays the role of the browser's IndexedDB: one shared object,
// many connections. `backend.failNextWrite = true` makes the next write throw
// OfflineStorageFullError after staging, committing nothing.
export function createMemoryBackend() {
  return { dbs: new Map(), failNextWrite: false };
}

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function dbFor(backend, userId) {
  if (!backend.dbs.has(userId)) {
    backend.dbs.set(userId, { meta: new Map(), queue: new Map(), blobs: new Map(), bundles: new Map() });
  }
  return backend.dbs.get(userId);
}

export async function openMemoryStoreForUser(backend, userId) {
  if (!isValidUserId(userId)) throw new OfflineUnavailableError("Invalid user id.");
  const db = dbFor(backend, userId);
  let closed = false;
  const live = () => {
    if (closed) throw new OfflineUnavailableError("Offline storage is closed.");
  };
  const maybeFail = () => {
    if (backend.failNextWrite) {
      backend.failNextWrite = false;
      throw new OfflineStorageFullError();
    }
  };
  const bundleKey = (p, g) => JSON.stringify([p, g]);

  return {
    userId,
    close() {
      closed = true;
    },
    async probe() {
      live();
    },
    async addItem(input, blob) {
      live();
      const existing = db.queue.get(input.id);
      if (existing) {
        if (classifyItemRecord(existing, userId) === "ok") return clone(existing);
        throw new Error("An unreadable record already uses this id.");
      }
      const seq = (db.meta.get("seq")?.n ?? 0) + 1;
      const item = { attempts: 0, ...clone(input), v: RECORD_VERSION, userId, seq, status: "pending" };
      let stagedBlob = null;
      if (blob) {
        item.blobId = blob.id;
        stagedBlob = { id: blob.id, userId, bytes: blob.bytes.slice(0), type: blob.type, size: blob.bytes.byteLength };
      }
      maybeFail();
      if (stagedBlob) db.blobs.set(stagedBlob.id, stagedBlob);
      db.queue.set(item.id, item);
      db.meta.set("seq", { n: seq });
      return clone(item);
    },
    async getItem(id) {
      live();
      const r = db.queue.get(id);
      return classifyItemRecord(r, userId) === "ok" ? clone(r) : null;
    },
    async getItems({ status, kind } = {}) {
      live();
      const items = [];
      let needsUpdate = 0;
      let corrupt = 0;
      db.queue.forEach((r) => {
        const state = classifyItemRecord(r, userId);
        if (state === "ok") {
          if ((!status || r.status === status) && (!kind || r.kind === kind)) items.push(clone(r));
        } else if (state === "needsUpdate") needsUpdate += 1;
        else corrupt += 1;
      });
      items.sort((a, b) => a.seq - b.seq);
      return { items, needsUpdate, corrupt };
    },
    async updateItem(id, patch) {
      live();
      const r = db.queue.get(id);
      if (classifyItemRecord(r, userId) !== "ok") return null;
      maybeFail();
      const next = { ...r, ...clone(patch), id: r.id, userId, v: r.v, seq: r.seq, kind: r.kind };
      db.queue.set(id, next);
      return clone(next);
    },
    async removeItem(id, { onlyStatus } = {}) {
      live();
      const r = db.queue.get(id);
      if (classifyItemRecord(r, userId) !== "ok" || (onlyStatus && r.status !== onlyStatus)) return false;
      db.queue.delete(id);
      if (r.blobId && db.blobs.get(r.blobId)?.userId === userId) db.blobs.delete(r.blobId);
      return true;
    },
    async getBlob(id) {
      live();
      const b = db.blobs.get(id);
      return b && b.userId === userId ? { ...b, bytes: b.bytes.slice(0) } : null;
    },
    async tryLease(owner, ttlMs, now = Date.now()) {
      live();
      const cur = db.meta.get("lease");
      if (cur && cur.owner !== owner && cur.until > now) return false;
      db.meta.set("lease", { owner, until: now + ttlMs });
      return true;
    },
    async releaseLease(owner) {
      live();
      if (db.meta.get("lease")?.owner === owner) db.meta.delete("lease");
    },
    async putBundle({ projectId, populationId, serverTime, data, summary = null }) {
      live();
      maybeFail();
      const now = new Date().toISOString();
      const record = {
        userId,
        projectId,
        populationId,
        savedAt: now,
        serverTime,
        lastUsedAt: now,
        approxBytes: JSON.stringify(data ?? null).length,
        summary: clone(summary),
        data: clone(data),
      };
      db.bundles.set(bundleKey(projectId, populationId), record);
      return clone(record);
    },
    async getBundle(projectId, populationId) {
      live();
      const r = db.bundles.get(bundleKey(projectId, populationId));
      return r && r.userId === userId ? clone(r) : null;
    },
    async touchBundle(projectId, populationId) {
      live();
      const r = db.bundles.get(bundleKey(projectId, populationId));
      if (r && r.userId === userId) r.lastUsedAt = new Date().toISOString();
    },
    async deleteBundle(projectId, populationId) {
      live();
      const k = bundleKey(projectId, populationId);
      if (db.bundles.get(k)?.userId === userId) db.bundles.delete(k);
    },
    async listBundles() {
      live();
      return [...db.bundles.values()]
        .filter((b) => b.userId === userId)
        .map(({ projectId, populationId, savedAt, serverTime, lastUsedAt, approxBytes, summary }) => ({
          projectId,
          populationId,
          savedAt,
          serverTime,
          lastUsedAt,
          approxBytes,
          summary: clone(summary) ?? null,
        }));
    },
    async getRemovalNotices() {
      live();
      return cleanNotices(clone(db.meta.get("removalNotices")?.items));
    },
    async addRemovalNotices(notices) {
      live();
      const current = cleanNotices(db.meta.get("removalNotices")?.items);
      const keys = new Set(notices.map((n) => n.key));
      const next = cleanNotices([...current.filter((n) => !keys.has(n.key)), ...clone(notices)]);
      db.meta.set("removalNotices", { items: next });
      return next;
    },
    async dismissRemovalNotice(key) {
      live();
      const next = cleanNotices(db.meta.get("removalNotices")?.items).filter((n) => n.key !== key);
      db.meta.set("removalNotices", { items: next });
      return next;
    },
    async hasData() {
      live();
      const mine = (r) => r?.userId === userId;
      return [...db.queue.values(), ...db.blobs.values(), ...db.bundles.values()].some(mine);
    },
    async usage() {
      live();
      const blobs = [...db.blobs.values()].filter((b) => b.userId === userId);
      const bundles = [...db.bundles.values()].filter((b) => b.userId === userId);
      return {
        items: (await this.getItems()).items.length,
        blobBytes: blobs.reduce((n, b) => n + b.size, 0),
        bundleBytes: bundles.reduce((n, b) => n + b.approxBytes, 0),
      };
    },
  };
}

// Raw access for tests that plant foreign / corrupt / newer records.
export function putRawQueueRecord(backend, userId, record) {
  dbFor(backend, userId).queue.set(record.id, record);
}
export function rawDump(backend) {
  return JSON.stringify([...backend.dbs.entries()].map(([u, d]) => [u, [...d.queue.values()], [...d.meta.entries()]]));
}
