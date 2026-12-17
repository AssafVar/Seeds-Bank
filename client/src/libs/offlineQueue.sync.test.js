import { buildBatches, classifyOutcome, createOfflineQueue } from "./offlineQueue";
import { createMemoryBackend, openMemoryStoreForUser } from "../test-utils/memoryOfflineStore";

// PR 7a additions to the queue: batches per project, result snapshots, cancel,
// nextDueAt, 403 and 404 handling.
const A = "AAAAAAAAAAAAAAAAAAAAAA";
const httpError = (status, headers = {}) => ({ response: { status, headers } });

describe("buildBatches groups by project", () => {
  const item = (id, projectId) => ({ id, projectId, payload: { v: 1 } });
  it("never mixes two projects in one batch and keeps seq order inside a project", () => {
    const batches = buildBatches([item("a1", "P1"), item("b1", "P2"), item("a2", "P1"), item("b2", "P2")]);
    expect(batches.map((b) => b.map((i) => i.id))).toEqual([["a1", "a2"], ["b1", "b2"]]);
  });
  it("still splits a project's items by count", () => {
    const many = Array.from({ length: 150 }, (_, i) => item(`i${i}`, "P1"));
    expect(buildBatches(many).map((b) => b.length)).toEqual([100, 50]);
  });
});

describe("403 and 404 classification", () => {
  it("403 is a wrong or stale session: park, do not mark items", () => {
    expect(classifyOutcome(httpError(403))).toEqual({ action: "needsSignIn", reason: "forbidden" });
    expect(classifyOutcome(httpError(401))).toMatchObject({ action: "needsSignIn", reason: "unauthorized" });
  });
  it("404 goes to attention", () => {
    expect(classifyOutcome(httpError(404))).toMatchObject({ action: "attention", code: "project_unavailable" });
  });
});

describe("queue (7a)", () => {
  let backend;
  let clock;
  let userId;
  const makeQueue = async (user = A) =>
    createOfflineQueue({
      store: await openMemoryStoreForUser(backend, user),
      getUserId: () => userId,
      now: () => clock,
      random: () => 0,
      newId: (() => {
        let n = 0;
        return () => `id-${(n += 1)}`;
      })(),
      locks: null,
      createChannel: () => null,
      storageTarget: null,
      ownerId: "owner",
    });
  const enq = (q, id, projectId = "p1", extra = {}) =>
    q.enqueue({ kind: "observation", id, projectId, plantId: `pl-${id}`, payload: { traitId: 1, value: 4, observedOn: "2026-12-16" }, ...extra });
  const ok = (batch) => ({ results: batch.map((i) => ({ clientId: i.id, status: "created" })) });

  beforeEach(() => {
    backend = createMemoryBackend();
    clock = Date.parse("2026-12-17T09:00:00Z");
    userId = A;
  });

  it("sends one request per project, each with only its own items", async () => {
    const q = await makeQueue();
    await enq(q, "o1", "P1");
    await enq(q, "o2", "P2");
    await enq(q, "o3", "P1");
    const sender = jest.fn(async (batch) => ok(batch));
    await q.processOnce(sender);
    expect(sender).toHaveBeenCalledTimes(2);
    expect(sender.mock.calls.map(([b]) => [b[0].projectId, b.map((i) => i.id)])).toEqual([
      ["P1", ["o1", "o3"]],
      ["P2", ["o2"]],
    ]);
  });

  it("a 404 for one project sends only that project's items to attention; Retry sends them again", async () => {
    const q = await makeQueue();
    await enq(q, "o1", "P1");
    await enq(q, "o2", "P2");
    const sender = jest.fn(async (batch) => {
      if (batch[0].projectId === "P1") throw httpError(404);
      return ok(batch);
    });
    const summary = await q.processOnce(sender);
    expect(summary).toMatchObject({ sent: 1, attention: 1 });
    const left = await q.list();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: "o1", status: "attention", lastError: { code: "project_unavailable" } });
    await q.requeue("o1");
    const second = jest.fn(async (batch) => ok(batch));
    await q.processOnce(second);
    expect(second).toHaveBeenCalledTimes(1);
    expect(await q.list()).toEqual([]);
  });

  it("a 403 keeps every item pending and untouched, and says why", async () => {
    const q = await makeQueue();
    await enq(q, "o1", "P1");
    await enq(q, "o2", "P2");
    const sender = jest.fn().mockRejectedValue(httpError(403));
    const summary = await q.processOnce(sender);
    expect(summary).toMatchObject({ needsSignIn: true, signInReason: "forbidden", attention: 0 });
    expect(sender).toHaveBeenCalledTimes(1);
    expect((await q.list()).map((i) => [i.id, i.status, i.attempts])).toEqual([["o1", "pending", 0], ["o2", "pending", 0]]);
  });

  it.each([
    ["an HTML 200 page", { data: "<html></html>" }],
    ["a body without results", {}],
  ])("%s retries and never marks attention", async (_label, answer) => {
    const q = await makeQueue();
    await enq(q, "o1");
    const summary = await q.processOnce(async () => answer);
    expect(summary).toMatchObject({ retried: 1, attention: 0 });
    expect((await q.list())[0]).toMatchObject({ status: "pending", attempts: 1 });
  });

  it.each([502, 503, 504])("a %s retries with a delay", async (status) => {
    const q = await makeQueue();
    await enq(q, "o1");
    await q.processOnce(jest.fn().mockRejectedValue(httpError(status)));
    expect((await q.list())[0]).toMatchObject({ status: "pending", attempts: 1, nextTryAt: clock + 5000 });
  });

  it("results carry what the screens show, and listeners hear each item once", async () => {
    const q = await makeQueue();
    await enq(q, "o1", "p1", { plantTag: "A-014", traitName: "Height", valueText: "33 cm" });
    const heard = [];
    q.onResult((r) => heard.push(r));
    const summary = await q.processOnce(async () => ({
      results: [{ clientId: "o1", status: "created", sameDayCount: 1, clamped: true, observation: { id: 9 } }],
    }));
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({
      id: "o1",
      action: "sent",
      plantTag: "A-014",
      traitName: "Height",
      valueText: "33 cm",
      observedOn: "2026-12-16",
      sameDayCount: 1,
      clamped: true,
      observation: { id: 9 },
    });
    expect(summary.results[0]).toMatchObject({ plantTag: "A-014" });
  });

  it("a throwing result listener never breaks sending", async () => {
    const q = await makeQueue();
    await enq(q, "o1");
    q.onResult(() => {
      throw new Error("screen bug");
    });
    expect(await q.processOnce(async (b) => ok(b))).toMatchObject({ sent: 1 });
  });

  it("unsubscribed listeners hear nothing", async () => {
    const q = await makeQueue();
    await enq(q, "o1");
    const fn = jest.fn();
    q.onResult(fn)();
    await q.processOnce(async (b) => ok(b));
    expect(fn).not.toHaveBeenCalled();
  });

  it("keeps valueText and the tapped time on the record", async () => {
    const q = await makeQueue();
    const item = await enq(q, "o1", "p1", { valueText: "Yes" });
    expect(item).toMatchObject({ valueText: "Yes", createdAt: new Date(clock).toISOString() });
  });

  describe("cancel", () => {
    it("removes a value that still waits", async () => {
      const q = await makeQueue();
      await enq(q, "o1");
      expect(await q.cancel("o1")).toEqual({ cancelled: true });
      expect(await q.list()).toEqual([]);
    });

    it("refuses an item that is sending, in attention, a photo, or unknown", async () => {
      const q = await makeQueue();
      await enq(q, "o1");
      await enq(q, "o2");
      await q.enqueue({ kind: "photo", id: "ph1", projectId: "p1", plantId: "pl", payload: {} });
      const store = await openMemoryStoreForUser(backend, A);
      await store.updateItem("o1", { status: "sending", lockedUntil: clock + 60000 });
      await q.markAttention("o2", { code: "c", message: "m" });
      expect(await q.cancel("o1")).toMatchObject({ cancelled: false, reason: "sending" });
      expect(await q.cancel("o2")).toMatchObject({ cancelled: false, reason: "attention" });
      expect(await q.cancel("ph1")).toMatchObject({ cancelled: false, reason: "not-a-value" });
      expect(await q.cancel("nope")).toMatchObject({ cancelled: false, reason: "missing" });
      expect(await q.list()).toHaveLength(3);
    });

    it("loses the race fairly: an item that started sending after the read is not removed", async () => {
      const q = await makeQueue();
      await enq(q, "o1");
      const store = await openMemoryStoreForUser(backend, A);
      const realGet = store.getItem;
      // Another tab flips the item to sending between the read and the delete.
      const racing = { ...store, getItem: async (id) => { const item = await realGet(id); await store.updateItem(id, { status: "sending" }); return item; } };
      const q2 = createOfflineQueue({
        store: racing,
        getUserId: () => A,
        now: () => clock,
        newId: () => "x",
        ownerId: "o2",
        locks: null,
        createChannel: () => null,
        storageTarget: null,
      });
      expect(await q2.cancel("o1")).toMatchObject({ cancelled: false, reason: "sending" });
      expect((await q.list())[0].status).toBe("sending");
    });

    it("never touches another user's item", async () => {
      const q = await makeQueue();
      await enq(q, "o1");
      userId = "BBBBBBBBBBBBBBBBBBBBBB";
      await expect(q.cancel("o1")).rejects.toThrow();
    });
  });

  describe("nextDueAt", () => {
    it("is null with nothing waiting and the earliest retry time otherwise", async () => {
      const q = await makeQueue();
      expect(await q.nextDueAt()).toBeNull();
      await enq(q, "o1");
      expect(await q.nextDueAt()).toBeNull();
      await q.release("o1", { retryAt: clock + 9000 });
      await enq(q, "o2");
      await q.release("o2", { retryAt: clock + 4000 });
      expect(await q.nextDueAt()).toBe(clock + 4000);
    });
  });

  it("discard only removes an item in attention", async () => {
    const q = await makeQueue();
    await enq(q, "o1");
    expect(await q.discard("o1")).toBe(false);
    await q.markAttention("o1", { code: "c", message: "m" });
    expect(await q.discard("o1")).toBe(true);
  });
});
