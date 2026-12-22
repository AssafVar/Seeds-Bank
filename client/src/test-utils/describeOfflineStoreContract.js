import { OfflineStorageFullError, OfflineUnavailableError } from "../libs/offlineStorage";

// Shared behaviour every offline store implementation must have. `env` gives:
//   reset()                       fresh empty "browser"
//   open(userId)                  a new connection for that user
//   putRaw(userId, record)        plant a raw queue record (no validation)
//   failNextWrite()               make the next write hit a quota error
//   dumpAll()                     serialized contents of every database (for secret scans)
export const USER_A = "AAAAAAAAAAAAAAAAAAAAAA";
export const USER_B = "BBBBBBBBBBBBBBBBBBBBBB";

const obs = (id, extra = {}) => ({
  id,
  kind: "observation",
  projectId: "p1",
  plantId: "plant-1",
  payload: { traitId: "t1", value: 4 },
  createdAt: "2026-12-16T09:00:00.000Z",
  ...extra,
});

export function describeOfflineStoreContract(name, env) {
  describe(`${name} offline store contract`, () => {
    let stores;
    const open = async (userId) => {
      const s = await env.open(userId);
      stores.push(s);
      return s;
    };

    beforeEach(async () => {
      await env.reset();
      stores = [];
    });
    afterEach(() => stores.forEach((s) => s.close()));

    it("adds items with increasing seq and reads them back in order", async () => {
      const store = await open(USER_A);
      const a = await store.addItem(obs("o1"));
      const b = await store.addItem(obs("o2"));
      expect(b.seq).toBeGreaterThan(a.seq);
      expect(a).toMatchObject({ status: "pending", attempts: 0, userId: USER_A, v: 1 });
      const { items, needsUpdate, corrupt } = await store.getItems();
      expect(items.map((i) => i.id)).toEqual(["o1", "o2"]);
      expect([needsUpdate, corrupt]).toEqual([0, 0]);
    });

    it("filters by status and kind", async () => {
      const store = await open(USER_A);
      await store.addItem(obs("o1"));
      await store.addItem(obs("o2"));
      await store.addItem({ ...obs("ph1"), kind: "photo" }, { id: "b1", bytes: new Uint8Array([1]).buffer, type: "image/jpeg" });
      await store.updateItem("o2", { status: "attention" });
      expect((await store.getItems({ status: "attention" })).items.map((i) => i.id)).toEqual(["o2"]);
      expect((await store.getItems({ kind: "photo" })).items.map((i) => i.id)).toEqual(["ph1"]);
    });

    it("adding an existing id returns the existing item without a new seq", async () => {
      const store = await open(USER_A);
      const first = await store.addItem(obs("o1"));
      const again = await store.addItem(obs("o1", { payload: { traitId: "t1", value: 1 } }));
      expect(again.seq).toBe(first.seq);
      expect(again.payload.value).toBe(4);
      expect((await store.getItems()).items).toHaveLength(1);
    });

    it("stores a photo blob with the item and removes both together", async () => {
      const store = await open(USER_A);
      const bytes = new Uint8Array([9, 8, 7]).buffer;
      const item = await store.addItem({ ...obs("ph1"), kind: "photo" }, { id: "ph1", bytes, type: "image/jpeg" });
      expect(item.blobId).toBe("ph1");
      const blob = await store.getBlob("ph1");
      expect(Array.from(new Uint8Array(blob.bytes))).toEqual([9, 8, 7]);
      expect(blob).toMatchObject({ type: "image/jpeg", size: 3, userId: USER_A });
      expect(await store.removeItem("ph1")).toBe(true);
      expect(await store.getBlob("ph1")).toBeNull();
      expect((await store.getItems()).items).toEqual([]);
    });

    it("updateItem changes fields but never identity fields", async () => {
      const store = await open(USER_A);
      const item = await store.addItem(obs("o1"));
      const next = await store.updateItem("o1", {
        status: "sending",
        attempts: 2,
        id: "other",
        userId: USER_B,
        seq: 99,
        v: 7,
        kind: "photo",
      });
      expect(next).toMatchObject({ id: "o1", userId: USER_A, seq: item.seq, v: 1, kind: "observation", status: "sending", attempts: 2 });
      expect(await store.updateItem("missing", { status: "pending" })).toBeNull();
    });

    it("two connections see each other's writes and share one seq counter", async () => {
      const tab1 = await open(USER_A);
      const tab2 = await open(USER_A);
      const a = await tab1.addItem(obs("o1"));
      const b = await tab2.addItem(obs("o2"));
      expect(b.seq).toBeGreaterThan(a.seq);
      expect((await tab1.getItems()).items.map((i) => i.id)).toEqual(["o1", "o2"]);
      expect((await tab2.getItems()).items.map((i) => i.id)).toEqual(["o1", "o2"]);
    });

    it("keeps users apart: B sees, counts, reads and changes nothing of A's", async () => {
      const a = await open(USER_A);
      await a.addItem({ ...obs("ph1"), kind: "photo" }, { id: "ph1", bytes: new Uint8Array([1]).buffer, type: "image/jpeg" });
      await a.putBundle({ projectId: "p1", populationId: "g1", serverTime: "t", data: { x: 1 } });
      const b = await open(USER_B);
      expect(await b.getItems()).toEqual({ items: [], needsUpdate: 0, corrupt: 0 });
      expect(await b.getItem("ph1")).toBeNull();
      expect(await b.getBlob("ph1")).toBeNull();
      expect(await b.getBundle("p1", "g1")).toBeNull();
      expect(await b.updateItem("ph1", { status: "attention" })).toBeNull();
      expect(await b.removeItem("ph1")).toBe(false);
      expect(await b.usage()).toEqual({ items: 0, blobBytes: 0, bundleBytes: 0 });
      // and A still has everything
      expect((await a.getItems()).items).toHaveLength(1);
      expect(await a.getBlob("ph1")).not.toBeNull();
    });

    it("signing back in as A (a new connection) sees A's items", async () => {
      const first = await open(USER_A);
      await first.addItem(obs("o1"));
      first.close();
      const again = await open(USER_A);
      expect((await again.getItems()).items.map((i) => i.id)).toEqual(["o1"]);
    });

    it("refuses an invalid user id", async () => {
      await expect(env.open("not-a-valid-id")).rejects.toBeInstanceOf(OfflineUnavailableError);
      await expect(env.open("../../etc/passwd..........")).rejects.toBeInstanceOf(OfflineUnavailableError);
      await expect(env.open(undefined)).rejects.toBeInstanceOf(OfflineUnavailableError);
    });

    it("skips and counts a record that belongs to another user", async () => {
      const a = await open(USER_A);
      await a.addItem(obs("o1"));
      await env.putRaw(USER_A, { ...obs("alien"), v: 1, userId: USER_B, kind: "observation", status: "pending", seq: 50 });
      const { items, corrupt } = await a.getItems();
      expect(items.map((i) => i.id)).toEqual(["o1"]);
      expect(corrupt).toBe(1);
      expect(await a.getItem("alien")).toBeNull();
      expect(await a.removeItem("alien")).toBe(false);
    });

    it("skips and counts corrupt records without crashing", async () => {
      const a = await open(USER_A);
      await a.addItem(obs("o1"));
      await env.putRaw(USER_A, { id: "bad1", userId: USER_A });
      await env.putRaw(USER_A, { id: "bad2", userId: USER_A, v: 1, kind: "nope", status: "pending", seq: 1 });
      await env.putRaw(USER_A, { id: "bad3", userId: USER_A, v: 1, kind: "observation", status: "pending", seq: "x" });
      const { items, corrupt } = await a.getItems();
      expect(items.map((i) => i.id)).toEqual(["o1"]);
      expect(corrupt).toBe(3);
    });

    it("keeps a newer-version record untouched and counts it as needs update", async () => {
      const a = await open(USER_A);
      const newer = { ...obs("future"), v: 99, userId: USER_A, kind: "observation", status: "pending", seq: 5, extra: "keep" };
      await env.putRaw(USER_A, newer);
      expect((await a.getItems()).needsUpdate).toBe(1);
      expect((await a.getItems()).items).toEqual([]);
      expect(await a.updateItem("future", { status: "attention" })).toBeNull();
      expect(await a.removeItem("future")).toBe(false);
      expect((await a.getItems()).needsUpdate).toBe(1);
    });

    it("a quota error stores nothing: no item, no blob, no seq burned", async () => {
      const a = await open(USER_A);
      const first = await a.addItem(obs("o1"));
      env.failNextWrite();
      await expect(
        a.addItem({ ...obs("ph1"), kind: "photo" }, { id: "ph1", bytes: new Uint8Array([1, 2]).buffer, type: "image/jpeg" })
      ).rejects.toBeInstanceOf(OfflineStorageFullError);
      expect((await a.getItems()).items.map((i) => i.id)).toEqual(["o1"]);
      expect(await a.getBlob("ph1")).toBeNull();
      const next = await a.addItem(obs("o2"));
      expect(next.seq).toBe(first.seq + 1);
    });

    it("stores no token, password or email in any record", async () => {
      const a = await open(USER_A);
      await a.addItem(obs("o1"));
      await a.putBundle({ projectId: "p1", populationId: "g1", serverTime: "t", data: { plants: [] } });
      const dump = await env.dumpAll();
      expect(dump).not.toMatch(/token|password|@|Bearer/i);
    });

    it("single-sender lease: held by one owner until it expires or is released", async () => {
      const a = await open(USER_A);
      expect(await a.tryLease("tab1", 1000, 10_000)).toBe(true);
      expect(await a.tryLease("tab2", 1000, 10_500)).toBe(false);
      expect(await a.tryLease("tab1", 1000, 10_500)).toBe(true);
      expect(await a.tryLease("tab2", 1000, 12_000)).toBe(true);
      await a.releaseLease("tab2");
      expect(await a.tryLease("tab1", 1000, 12_001)).toBe(true);
    });

    it("bundles: put, get, touch, delete, usage", async () => {
      const a = await open(USER_A);
      const saved = await a.putBundle({ projectId: "p1", populationId: "g1", serverTime: "2026-12-16T00:00:00Z", data: { plants: [1, 2] } });
      expect(saved.approxBytes).toBeGreaterThan(0);
      expect((await a.getBundle("p1", "g1")).data).toEqual({ plants: [1, 2] });
      expect(await a.getBundle("p1", "other")).toBeNull();
      await a.touchBundle("p1", "g1");
      expect((await a.usage()).bundleBytes).toBe(saved.approxBytes);
      await a.deleteBundle("p1", "g1");
      expect(await a.getBundle("p1", "g1")).toBeNull();
    });

    it("removeItem with onlyStatus deletes only an item that still has that status", async () => {
      const a = await open(USER_A);
      await a.addItem(obs("o1"));
      await a.updateItem("o1", { status: "sending" });
      expect(await a.removeItem("o1", { onlyStatus: "pending" })).toBe(false);
      expect((await a.getItems()).items).toHaveLength(1);
      await a.updateItem("o1", { status: "pending" });
      expect(await a.removeItem("o1", { onlyStatus: "pending" })).toBe(true);
      expect((await a.getItems()).items).toEqual([]);
    });

    it("hasData ignores the meta keys and an empty database, and counts records", async () => {
      const a = await open(USER_A);
      expect(await a.hasData()).toBe(false);
      await a.probe();
      await a.tryLease("tab1", 1000, 10_000);
      expect(await a.hasData()).toBe(false);
      await a.addItem(obs("o1"));
      expect(await a.hasData()).toBe(true);
      await a.removeItem("o1");
      expect(await a.hasData()).toBe(false); // seq stays in meta but is not data
      await a.putBundle({ projectId: "p1", populationId: "g1", serverTime: "t", data: {} });
      expect(await a.hasData()).toBe(true);
      await a.deleteBundle("p1", "g1");
      expect(await a.hasData()).toBe(false);
      const b = await open(USER_B);
      await a.addItem(obs("o2"));
      expect(await b.hasData()).toBe(false);
    });

    it("listBundles lists this user's prepared populations without their data", async () => {
      const a = await open(USER_A);
      await a.putBundle({ projectId: "p1", populationId: "g1", serverTime: "t", data: { plants: [1] } });
      await a.putBundle({ projectId: "p1", populationId: "g2", serverTime: "t", data: { plants: [2] } });
      const list = await a.listBundles();
      expect(list.map((b) => b.populationId).sort()).toEqual(["g1", "g2"]);
      expect(list[0]).not.toHaveProperty("data");
      expect(list[0]).toMatchObject({ projectId: "p1", approxBytes: expect.any(Number) });
      const b = await open(USER_B);
      expect(await b.listBundles()).toEqual([]);
    });

    it("listBundles carries the small display summary, not the data", async () => {
      const a = await open(USER_A);
      await a.putBundle({ projectId: "p1", populationId: 7, serverTime: "t", data: { plants: [1] }, summary: { populationName: "Spring", plantCount: 1 } });
      const [entry] = await a.listBundles();
      expect(entry.summary).toEqual({ populationName: "Spring", plantCount: 1 });
      expect(entry).not.toHaveProperty("data");
    });

    it("removal notices: kept per user, replaced by key, dismissed one by one, never counted as data", async () => {
      const a = await open(USER_A);
      expect(await a.getRemovalNotices()).toEqual([]);
      await a.addRemovalNotices([{ key: "p1:7", projectId: "p1", name: "Spring" }]);
      await a.addRemovalNotices([{ key: "p1:8", projectId: "p1", name: "Autumn" }, { key: "p1:7", projectId: "p1", name: "Spring 2" }]);
      expect((await a.getRemovalNotices()).map((n) => n.name).sort()).toEqual(["Autumn", "Spring 2"]);
      expect(await a.hasData()).toBe(false);
      const b = await open(USER_B);
      expect(await b.getRemovalNotices()).toEqual([]);
      await a.dismissRemovalNotice("p1:7");
      expect((await a.getRemovalNotices()).map((n) => n.key)).toEqual(["p1:8"]);
      // another connection of the same user still sees it (reload)
      const again = await open(USER_A);
      expect((await again.getRemovalNotices()).map((n) => n.key)).toEqual(["p1:8"]);
    });

    it("probe succeeds on a working store", async () => {
      const a = await open(USER_A);
      await expect(a.probe()).resolves.toBeUndefined();
    });
  });
}
