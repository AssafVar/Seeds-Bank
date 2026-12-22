import {
  BUNDLE_PAGE_SIZE,
  BundlePrepareError,
  MAX_BUNDLE_PAGES,
  MIN_FREE_BYTES,
  SWEEP_DAYS,
  createBundleManager,
  daysSince,
  prepareBundle,
  readyInfo,
  removeOnText,
  sweepBundles,
  validatePage,
} from "./offlineBundles";
import { createOfflineQueue } from "./offlineQueue";
import { createMemoryBackend, openMemoryStoreForUser } from "../test-utils/memoryOfflineStore";

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";
const DAY = 24 * 60 * 60 * 1000;
const PLENTY = async () => ({ usage: 0, quota: 10 * MIN_FREE_BYTES, free: 10 * MIN_FREE_BYTES });

const plantsOf = (from, n) => Array.from({ length: n }, (_, i) => ({ plantId: `pl${from + i}`, tag: `T-${from + i}`, label: "L", version: 1, traits: [], photoCount: 0 }));
// A server bundle page: `total` plants, 500 per page.
const pageOf = (page, total, over = {}) => ({
  serverTime: "2026-12-20T10:00:00Z",
  projectId: "p1",
  population: { id: 7, label: "F3", name: "Spring F3" },
  traits: [{ id: 1, name: "Height", type: "number", unit: "cm", displayOrder: 1, options: [] }],
  plants: { items: plantsOf((page - 1) * BUNDLE_PAGE_SIZE, Math.min(BUNDLE_PAGE_SIZE, total - (page - 1) * BUNDLE_PAGE_SIZE)), totalCount: total, page, pageSize: BUNDLE_PAGE_SIZE, totalPages: Math.ceil(total / BUNDLE_PAGE_SIZE) },
  ...over,
});

const setup = async (userId = A) => {
  const backend = createMemoryBackend();
  const store = await openMemoryStoreForUser(backend, userId);
  return { backend, store };
};
const base = (store, extra = {}) => ({ store, getUserId: () => store.userId, projectId: "p1", populationId: 7, names: { populationName: "Spring F3", lineName: "Roma", projectName: "Heirloom" }, estimateFn: PLENTY, ...extra });

describe("prepareBundle", () => {
  it("fetches every page (3 pages for 1200 plants) and writes ONE bundle with all plants", async () => {
    const { store } = await setup();
    const fetchPage = jest.fn(async (page) => pageOf(page, 1200));
    const progress = [];
    await prepareBundle(base(store, { fetchPage, onProgress: (d, t) => progress.push([d, t]) }));
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([1, 2, 3]);
    expect(progress).toEqual([[500, 1200], [1000, 1200], [1200, 1200]]);
    const saved = await store.getBundle("p1", 7);
    expect(saved.data.plants).toHaveLength(1200);
    expect(saved.data.population).toEqual({ id: 7, label: "F3", name: "Spring F3" });
    expect(saved.summary).toMatchObject({ populationName: "Spring F3", lineName: "Roma", projectName: "Heirloom", plantCount: 1200, traitCount: 1 });
    expect((await store.listBundles())).toHaveLength(1);
  });

  it("saves the project's population list (ids and names only) with the summary", async () => {
    const { store } = await setup();
    const populations = [{ id: 7, name: "Spring F3", label: "F3", lineName: "Roma", plantCount: 3, token: "secret", email: "a@b.c" }, { id: "x" }];
    await prepareBundle(base(store, { fetchPage: async (p) => pageOf(p, 3), names: { populationName: "Spring F3", populations } }));
    const saved = await store.getBundle("p1", 7);
    expect(saved.summary.populations).toEqual([{ id: 7, name: "Spring F3", label: "F3", lineName: "Roma", plantCount: 3 }]);
    expect(JSON.stringify(saved)).not.toMatch(/secret|a@b/);
  });

  it("is atomic: page 2 failing saves nothing", async () => {
    const { store } = await setup();
    const fetchPage = jest.fn(async (page) => {
      if (page === 2) throw Object.assign(new Error("boom"), { response: { status: 500 } });
      return pageOf(page, 1200);
    });
    await expect(prepareBundle(base(store, { fetchPage }))).rejects.toMatchObject({ kind: "failed" });
    expect(await store.listBundles()).toEqual([]);
    expect(await store.hasData()).toBe(false);
  });

  it("refuses to start under 50 MB free (pre-flight) and calls the server not at all", async () => {
    const { store } = await setup();
    const fetchPage = jest.fn();
    const low = async () => ({ usage: 0, quota: MIN_FREE_BYTES - 1, free: MIN_FREE_BYTES - 1 });
    await expect(prepareBundle(base(store, { fetchPage, estimateFn: low }))).rejects.toMatchObject({ kind: "nospace" });
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("goes on when the browser cannot say how much room there is", async () => {
    const { store } = await setup();
    await prepareBundle(base(store, { fetchPage: async (p) => pageOf(p, 3), estimateFn: async () => null }));
    expect(await store.getBundle("p1", 7)).not.toBeNull();
  });

  it("a write that runs out of room is reported as no space and keeps nothing", async () => {
    const { backend, store } = await setup();
    backend.failNextWrite = true;
    await expect(prepareBundle(base(store, { fetchPage: async (p) => pageOf(p, 3) }))).rejects.toMatchObject({ kind: "nospace" });
    expect(await store.listBundles()).toEqual([]);
  });

  it.each([
    [403, "noaccess"],
    [404, "noaccess"],
    [401, "signin"],
    [500, "failed"],
    [undefined, "failed"],
  ])("a server answer of %s is %s", async (status, kind) => {
    const { store } = await setup();
    const err = status ? { response: { status } } : new Error("network");
    await expect(prepareBundle(base(store, { fetchPage: async () => { throw err; } }))).rejects.toMatchObject({ kind });
    expect(await store.listBundles()).toEqual([]);
  });

  it("rejects an answer for another project or population, and writes nothing", async () => {
    const { store } = await setup();
    await expect(prepareBundle(base(store, { fetchPage: async (p) => pageOf(p, 3, { projectId: "other" }) }))).rejects.toMatchObject({ kind: "invalid" });
    await expect(prepareBundle(base(store, { fetchPage: async (p) => pageOf(p, 3, { population: { id: 8, label: "x", name: "x" } }) }))).rejects.toMatchObject({ kind: "invalid" });
    expect(await store.listBundles()).toEqual([]);
  });

  it("rejects a malformed answer", async () => {
    const { store } = await setup();
    for (const bad of [null, "<html>", {}, { ...pageOf(1, 3), plants: null }, { ...pageOf(1, 3), traits: "x" }, { ...pageOf(1, 3), plants: { items: [{ tag: "x" }], totalCount: 1 } }]) {
      await expect(prepareBundle(base(store, { fetchPage: async () => bad }))).rejects.toBeInstanceOf(BundlePrepareError);
    }
    expect(await store.listBundles()).toEqual([]);
  });

  it("refuses a population with more than 20 pages", async () => {
    const { store } = await setup();
    const big = jest.fn(async (p) => {
      const page = pageOf(p, 9000);
      page.plants.totalPages = MAX_BUNDLE_PAGES + 1;
      return page;
    });
    await expect(prepareBundle(base(store, { fetchPage: big }))).rejects.toMatchObject({ kind: "invalid" });
    expect(big).toHaveBeenCalledTimes(1);
    expect(await store.listBundles()).toEqual([]);
  });

  it("drops the data when the signed-in user changed during the download", async () => {
    const { store } = await setup();
    let current = A;
    const fetchPage = async (p) => {
      if (p === 2) current = B; // the account switched while page 2 was coming
      return pageOf(p, 1200);
    };
    await expect(prepareBundle(base(store, { fetchPage, getUserId: () => current }))).rejects.toMatchObject({ kind: "cancelled" });
    expect(await store.listBundles()).toEqual([]);
  });

  it("Cancel between pages saves nothing", async () => {
    const { store } = await setup();
    let stop = false;
    const fetchPage = async (p) => {
      if (p === 1) stop = true;
      return pageOf(p, 1200);
    };
    await expect(prepareBundle(base(store, { fetchPage, shouldStop: () => stop }))).rejects.toMatchObject({ kind: "cancelled" });
    expect(await store.listBundles()).toEqual([]);
  });

  it("stores no token, no user name and no email in the record", async () => {
    const { store } = await setup();
    await prepareBundle(base(store, { fetchPage: async (p) => pageOf(p, 3) }));
    const raw = JSON.stringify([await store.getBundle("p1", 7), await store.listBundles()]);
    expect(raw).not.toMatch(/token|Bearer|password|@/i);
  });
});

describe("validatePage", () => {
  it("accepts a good page and returns it", () => {
    const page = pageOf(1, 2);
    expect(validatePage(page, { projectId: "p1", populationId: "7" })).toBe(page);
  });
});

describe("sweepBundles (30 days unused)", () => {
  const seed = async (store, id, plantIds = ["pl1"]) => {
    await store.putBundle({ projectId: "p1", populationId: id, serverTime: "t", data: { plants: plantIds.map((plantId) => ({ plantId })) }, summary: { populationName: `Pop ${id}` } });
  };
  const now = Date.parse("2026-12-20T12:00:00Z");
  // The memory store stamps lastUsedAt "now", so the tests age a bundle by wrapping listBundles.

  it("removes only bundles unused for more than 30 days, and leaves queue items and blobs alone", async () => {
    const backend = createMemoryBackend();
    const store = await openMemoryStoreForUser(backend, A);
    await seed(store, 1);
    await seed(store, 2);
    // age through a store wrapper: listBundles reports the aged times
    const aged = { ...store, listBundles: async () => (await store.listBundles()).map((b) => ({ ...b, lastUsedAt: new Date(now - (b.populationId === 1 ? 31 : 29) * DAY).toISOString() })) };
    const queue = createOfflineQueue({ store, getUserId: () => A });
    await queue.enqueue({ kind: "observation", id: "c1", projectId: "p9", plantId: "other", payload: { traitId: 1, value: 4, observedOn: "2026-12-17" } });
    await queue.enqueue({ kind: "photo", id: "ph1", projectId: "p9", plantId: "other", payload: { photoId: "ph1" }, blob: { bytes: new ArrayBuffer(8), type: "image/jpeg" } });
    const before = await store.getItems();
    const removed = await sweepBundles({ store: aged, now });
    expect(removed.map((b) => b.populationId)).toEqual([1]);
    expect(await store.getBundle("p1", 1)).toBeNull();
    expect(await store.getBundle("p1", 2)).not.toBeNull();
    expect((await store.getItems()).items).toEqual(before.items);
    expect(await store.getBlob(before.items.find((i) => i.kind === "photo").blobId)).not.toBeNull();
  });

  it("keeps an old bundle that still has a waiting value for one of its plants", async () => {
    const backend = createMemoryBackend();
    const store = await openMemoryStoreForUser(backend, A);
    await seed(store, 1, ["pl1", "pl2"]);
    const aged = { ...store, listBundles: async () => (await store.listBundles()).map((b) => ({ ...b, lastUsedAt: new Date(now - 40 * DAY).toISOString() })) };
    const queue = createOfflineQueue({ store, getUserId: () => A });
    await queue.enqueue({ kind: "observation", id: "c1", projectId: "p1", plantId: "pl2", payload: { traitId: 1, value: 4, observedOn: "2026-12-17" } });
    expect(await sweepBundles({ store: aged, now })).toEqual([]);
    expect(await store.getBundle("p1", 1)).not.toBeNull();
  });

  it("keeps an old bundle when a waiting item has the same project, even for a plant not in the copy", async () => {
    const backend = createMemoryBackend();
    const store = await openMemoryStoreForUser(backend, A);
    await seed(store, 1, ["pl1"]);
    const aged = { ...store, listBundles: async () => (await store.listBundles()).map((b) => ({ ...b, lastUsedAt: new Date(now - 40 * DAY).toISOString() })) };
    const queue = createOfflineQueue({ store, getUserId: () => A });
    await queue.enqueue({ kind: "observation", id: "c1", projectId: "p1", plantId: "not-in-copy", payload: { traitId: 1, value: 4, observedOn: "2026-12-17" } });
    expect(await sweepBundles({ store: aged, now })).toEqual([]);
    expect(await store.getBundle("p1", 1)).not.toBeNull();
  });

  it("never removes a bundle whose date is unreadable", async () => {
    const backend = createMemoryBackend();
    const store = await openMemoryStoreForUser(backend, A);
    await seed(store, 1);
    const garbled = { ...store, listBundles: async () => (await store.listBundles()).map((b) => ({ ...b, lastUsedAt: "not a date" })) };
    expect(await sweepBundles({ store: garbled, now })).toEqual([]);
  });

  it("another account's bundles are never read or removed", async () => {
    const backend = createMemoryBackend();
    const a = await openMemoryStoreForUser(backend, A);
    const b = await openMemoryStoreForUser(backend, B);
    await seed(a, 1);
    const farFuture = Date.parse("2030-01-01T00:00:00Z");
    expect(await sweepBundles({ store: b, now: farFuture })).toEqual([]);
    expect(await a.getBundle("p1", 1)).not.toBeNull();
    expect(await sweepBundles({ store: a, now: farFuture })).toHaveLength(1);
  });
});

describe("times for the cards", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  it("daysSince counts whole days, never negative", () => {
    expect(daysSince("2026-12-18T12:00:00Z", now)).toBe(2);
    expect(daysSince("2027-01-01T00:00:00Z", now)).toBe(0);
    expect(daysSince("nope", now)).toBe(0);
  });
  it("removeOnText is the day 30 after last use", () => {
    expect(removeOnText("2026-12-15T10:00:00Z")).toMatch(/^\d{1,2} (Jan)$/);
    expect(SWEEP_DAYS).toBe(30);
  });
  it("is expiring from 7 days before removal and stale after 7 days old, online only", () => {
    const entry = (lastUsed, saved) => ({ lastUsedAt: new Date(now - lastUsed * DAY).toISOString(), savedAt: new Date(now - saved * DAY).toISOString() });
    expect(readyInfo(entry(22, 22), { now }).expiring).toBe(false);
    expect(readyInfo(entry(23, 23), { now }).expiring).toBe(true);
    expect(readyInfo(entry(1, 8), { now, online: true }).stale).toBe(true);
    expect(readyInfo(entry(1, 8), { now, online: false }).stale).toBe(false);
    expect(readyInfo(entry(1, 7), { now, online: true }).stale).toBe(false);
    expect(readyInfo(entry(1, 0), { now }).saved).toMatch(/^Saved \d\d:\d\d$/);
  });
});

describe("createBundleManager", () => {
  const make = async (over = {}) => {
    const { backend, store } = await setup();
    const announce = jest.fn();
    const fetchPage = jest.fn(async (projectId, populationId, page) => pageOf(page, 3));
    const manager = createBundleManager({ store, getUserId: () => store.userId, fetchPage, announce, estimateFn: PLENTY, ...over });
    return { backend, store, announce, fetchPage: over.fetchPage ?? fetchPage, manager };
  };
  const names = { populationName: "Spring F3", lineName: "Roma", projectName: "Heirloom" };

  it("prepares, lists, announces start and done, and removes with a spoken confirmation", async () => {
    const { manager, announce, fetchPage } = await make();
    await manager.refresh();
    expect(manager.getSnapshot().loaded).toBe(true);
    const seen = [];
    manager.subscribe(() => seen.push(Object.values(manager.getSnapshot().jobs).map((j) => j.status)));
    expect(await manager.prepare({ projectId: "p1", populationId: 7, names })).toEqual({ ok: true });
    expect(fetchPage).toHaveBeenCalledWith("p1", 7, 1);
    expect(seen.flat()).toContain("preparing");
    expect(manager.getSnapshot().jobs).toEqual({});
    expect(manager.find("p1", 7)).toMatchObject({ projectId: "p1", populationId: 7, summary: { populationName: "Spring F3", plantCount: 3 } });
    expect(announce.mock.calls.map((c) => c[0])).toEqual(["Preparing Spring F3.", "Spring F3 is ready offline."]);
    await manager.remove("p1", 7);
    expect(manager.find("p1", 7)).toBeNull();
    expect(announce).toHaveBeenLastCalledWith("Spring F3 was removed from this phone.");
  });

  it("a failed download is reported and announced, and Cancel returns to nothing without an error", async () => {
    const { manager, announce } = await make({ fetchPage: jest.fn(async () => { throw Object.assign(new Error("HTTP 500"), { response: { status: 500 } }); }) });
    expect(await manager.prepare({ projectId: "p1", populationId: 7, names })).toEqual({ ok: false, kind: "failed" });
    expect(manager.getSnapshot().jobs["p1:7"]).toMatchObject({ status: "failed", kind: "failed" });
    expect(announce).toHaveBeenLastCalledWith("Could not prepare Spring F3.");
    manager.clearJob("p1", 7);
    expect(manager.getSnapshot().jobs).toEqual({});

    let release;
    const gate = new Promise((r) => { release = r; });
    const { manager: m2 } = await make({ fetchPage: jest.fn(async (p, g, page) => { await gate; return pageOf(page, 1200); }) });
    const running = m2.prepare({ projectId: "p1", populationId: 7, names });
    m2.cancel("p1", 7);
    release();
    expect(await running).toEqual({ ok: false, kind: "cancelled" });
    expect(m2.getSnapshot().jobs).toEqual({});
    expect(m2.getSnapshot().list).toEqual([]);
  });

  it("a second prepare of the same population while one runs does nothing", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { manager, fetchPage } = await make({ fetchPage: jest.fn(async (p, g, page) => { await gate; return pageOf(page, 3); }) });
    const first = manager.prepare({ projectId: "p1", populationId: 7, names });
    expect(await manager.prepare({ projectId: "p1", populationId: 7, names })).toEqual({ ok: false, kind: "busy" });
    release();
    await first;
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it("the sweep keeps one notice per removed bundle until it is dismissed", async () => {
    const { store, manager } = await make({ now: () => Date.parse("2030-01-01T00:00:00Z") });
    await store.putBundle({ projectId: "p1", populationId: 7, serverTime: "t", data: { plants: [] }, summary: { populationName: "Spring F3" } });
    const removed = await manager.sweep();
    expect(removed).toHaveLength(1);
    expect(manager.getSnapshot().notices).toEqual([{ key: "p1:7", projectId: "p1", name: "Spring F3" }]);
    expect(manager.getSnapshot().list).toEqual([]);
    manager.dismissNotice("p1:7");
    expect(manager.getSnapshot().notices).toEqual([]);
  });

  it("the removal notice survives a reload (kept in the user's own store) and goes when dismissed or prepared again", async () => {
    const { backend, store, manager } = await make({ now: () => Date.parse("2030-01-01T00:00:00Z") });
    await store.putBundle({ projectId: "p1", populationId: 7, serverTime: "t", data: { plants: [] }, summary: { populationName: "Spring F3" } });
    await manager.sweep();
    // a new page load: a fresh store connection and manager for the same user
    const store2 = await openMemoryStoreForUser(backend, store.userId);
    const manager2 = createBundleManager({ store: store2, getUserId: () => store2.userId, fetchPage: async (p, g, page) => pageOf(page, 3), estimateFn: PLENTY });
    await manager2.refresh();
    expect(manager2.getSnapshot().notices).toEqual([{ key: "p1:7", projectId: "p1", name: "Spring F3" }]);
    // another account on the same phone never sees it
    const other = await openMemoryStoreForUser(backend, "ZZZZZZZZZZZZZZZZZZZZZZ");
    const manager3 = createBundleManager({ store: other, getUserId: () => other.userId, fetchPage: async () => null, estimateFn: PLENTY });
    await manager3.refresh();
    expect(manager3.getSnapshot().notices).toEqual([]);
    // preparing it again makes the notice untrue
    await manager2.prepare({ projectId: "p1", populationId: 7, names });
    expect(manager2.getSnapshot().notices).toEqual([]);
    expect(await store2.getRemovalNotices()).toEqual([]);
  });

  it("removeAll removes every prepared copy of this user and leaves waiting values, photos and other users alone", async () => {
    const { backend, store, manager, announce } = await make();
    await manager.prepare({ projectId: "p1", populationId: 7, names });
    await store.putBundle({ projectId: "p2", populationId: 8, serverTime: "t", data: { plants: [] }, summary: { populationName: "Autumn" } });
    await manager.refresh();
    await store.addItem({ id: "o1", kind: "observation", projectId: "p1", plantId: "a", payload: {} });
    await store.addItem({ id: "ph1", kind: "photo", projectId: "p1", plantId: "a", payload: {} }, { id: "b1", bytes: new Uint8Array([0xff, 0xd8, 0xff]).buffer, type: "image/jpeg" });
    const other = await openMemoryStoreForUser(backend, "ZZZZZZZZZZZZZZZZZZZZZZ");
    await other.putBundle({ projectId: "p1", populationId: 7, serverTime: "t", data: {} });
    expect(await manager.removeAll()).toBe(2);
    expect(manager.getSnapshot().list).toEqual([]);
    expect(announce).toHaveBeenLastCalledWith("2 populations were removed from this phone.");
    const { items } = await store.getItems();
    expect(items.map((i) => i.id)).toEqual(["o1", "ph1"]);
    expect(await store.getBlob("b1")).not.toBeNull();
    expect(await other.listBundles()).toHaveLength(1);
    expect(await manager.removeAll()).toBe(0);
  });

  it("touch moves the last-used time forward and closed managers do nothing", async () => {
    const { manager, store } = await make();
    await manager.prepare({ projectId: "p1", populationId: 7, names });
    const before = (await store.getBundle("p1", 7)).lastUsedAt;
    await new Promise((r) => setTimeout(r, 5));
    await manager.touch("p1", 7);
    expect(Date.parse((await store.getBundle("p1", 7)).lastUsedAt)).toBeGreaterThan(Date.parse(before));
    manager.close();
    expect(await manager.prepare({ projectId: "p1", populationId: 8, names })).toEqual({ ok: false, kind: "busy" });
  });
});

describe("removeAll failure paths", () => {
  it("one failed delete does not stop the rest, and it throws at the end; a closed manager does nothing", async () => {
    const { backend, store } = await setup();
    await store.putBundle({ projectId: "p1", populationId: 1, serverTime: "t", data: {} });
    await store.putBundle({ projectId: "p1", populationId: 2, serverTime: "t", data: {} });
    const real = store.deleteBundle.bind(store);
    const flaky = { ...store, deleteBundle: jest.fn(async (p, g) => { if (g === 1) throw new Error("x"); return real(p, g); }) };
    const manager = createBundleManager({ store: flaky, getUserId: () => store.userId, fetchPage: async () => null, estimateFn: PLENTY });
    await expect(manager.removeAll()).rejects.toThrow();
    expect((await store.listBundles()).map((b) => b.populationId)).toEqual([1]);
    manager.close();
    expect(await manager.removeAll()).toBe(0);
    expect(backend).toBeDefined();
  });
});
