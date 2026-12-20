import {
  BACKOFF_MAX_MS,
  MAX_BATCH_ITEMS,
  OfflineNoUserError,
  backoffDelay,
  buildBatches,
  classifyItemResult,
  classifyOutcome,
  classifyPhotoOutcome,
  createOfflineQueue,
} from "./offlineQueue";
import { OfflineStorageFullError, OfflineUnavailableError } from "./offlineStorage";
import { createMemoryBackend, openMemoryStoreForUser, putRawQueueRecord, rawDump } from "../test-utils/memoryOfflineStore";

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";

const httpError = (status, headers = {}) => ({ response: { status, headers } });

describe("classifyOutcome", () => {
  it.each([
    ["network error (no response)", {}, "retry"],
    ["timeout", { code: "ECONNABORTED" }, "retry"],
    ["408", httpError(408), "retry"],
    ["429", httpError(429), "retry"],
    ["500", httpError(500), "retry"],
    ["502", httpError(502), "retry"],
    ["503", httpError(503), "retry"],
    ["504", httpError(504), "retry"],
    ["401", httpError(401), "needsSignIn"],
    ["400", httpError(400), "split"],
    ["413", httpError(413), "split"],
    ["403 (wrong account for the route)", httpError(403), "needsSignIn"],
    ["404", httpError(404), "attention"],
    ["409", httpError(409), "attention"],
  ])("%s -> %s", (_label, error, action) => {
    expect(classifyOutcome(error).action).toBe(action);
  });

  it("never classifies a network failure or 429/5xx as final", () => {
    [undefined, null, {}, httpError(429), httpError(500), httpError(599)].forEach((e) =>
      expect(classifyOutcome(e).action).toBe("retry")
    );
  });

  it("honours Retry-After on 429 and caps it", () => {
    expect(classifyOutcome(httpError(429, { "retry-after": "12" })).retryAfterMs).toBe(12000);
    expect(classifyOutcome(httpError(429, { "retry-after": "99999" })).retryAfterMs).toBe(300000);
    expect(classifyOutcome(httpError(429)).retryAfterMs).toBeNull();
  });

  it("explains 404 as the project being unavailable", () => {
    expect(classifyOutcome(httpError(404))).toMatchObject({ code: "project_unavailable" });
  });
});

describe("classifyItemResult", () => {
  it("created and replayed are sent; rejected needs attention with its code", () => {
    expect(classifyItemResult({ status: "created" }).action).toBe("sent");
    expect(classifyItemResult({ status: "replayed" }).action).toBe("sent");
    expect(classifyItemResult({ status: "rejected", code: "trait_archived", message: "m", field: "value" })).toMatchObject({
      action: "attention",
      code: "trait_archived",
      message: "m",
      field: "value",
    });
  });
  it("keeps sameDayCount, clamped and observation for the screens that use them", () => {
    const observation = { id: 7, value: 4 };
    expect(classifyItemResult({ status: "created", sameDayCount: 2, clamped: true, observation })).toMatchObject({
      action: "sent",
      sameDayCount: 2,
      clamped: true,
      observation,
    });
  });
  it("an unknown outcome is never treated as sent", () => {
    expect(classifyItemResult({ status: "weird" }).action).toBe("attention");
    expect(classifyItemResult(undefined).action).toBe("attention");
  });
});

describe("classifyPhotoOutcome", () => {
  it("retries transient upload errors and sends the rest to attention", () => {
    expect(classifyPhotoOutcome({ response: { status: 503, headers: {} } }).action).toBe("retry");
    expect(classifyPhotoOutcome({}).action).toBe("retry");
    expect(classifyPhotoOutcome({ response: { status: 404, headers: {} } })).toMatchObject({ action: "attention", code: "plant_gone" });
  });
});

describe("backoffDelay", () => {
  it("doubles from 5 s, caps at 5 minutes, adds up to 20% jitter", () => {
    expect(backoffDelay(0, () => 0)).toBe(5000);
    expect(backoffDelay(1, () => 0)).toBe(10000);
    expect(backoffDelay(3, () => 0)).toBe(40000);
    expect(backoffDelay(30, () => 0)).toBe(BACKOFF_MAX_MS);
    expect(backoffDelay(0, () => 0.999)).toBeLessThanOrEqual(6000);
    expect(backoffDelay(0, () => 0.999)).toBeGreaterThan(5000);
  });
});

describe("buildBatches", () => {
  const items = (n, size = 10) => Array.from({ length: n }, (_, i) => ({ id: `i${i}`, payload: { v: "x".repeat(size) } }));
  it("caps a batch at 100 items", () => {
    const batches = buildBatches(items(250));
    expect(batches.map((b) => b.length)).toEqual([MAX_BATCH_ITEMS, MAX_BATCH_ITEMS, 50]);
  });
  it("caps a batch by JSON size and keeps order", () => {
    const batches = buildBatches(items(10, 30000));
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.flat().map((i) => i.id)).toEqual(items(10).map((i) => i.id));
    batches.forEach((b) => expect(b.length).toBeLessThanOrEqual(3));
  });
  it("gives one oversized item its own batch and handles nothing", () => {
    expect(buildBatches(items(1, 500000))).toHaveLength(1);
    expect(buildBatches([])).toEqual([]);
  });
});

describe("offline queue", () => {
  let backend;
  let clock;
  let userId;
  let ids;

  const makeQueue = async (user = A, extra = {}) => {
    const store = await openMemoryStoreForUser(backend, user);
    return createOfflineQueue({
      store,
      getUserId: () => userId,
      now: () => clock,
      random: () => 0,
      newId: () => `id-${ids++}`,
      locks: null,
      createChannel: () => null,
      storageTarget: null,
      ownerId: "owner",
      ...extra,
    });
  };
  const enqueueObs = (q, id, extra = {}) =>
    q.enqueue({ kind: "observation", projectId: "p1", plantId: "pl1", payload: { v: 1 }, id, ...extra });
  const ok = (batch) => ({ results: batch.map((i) => ({ clientId: i.id, status: "created" })) });

  beforeEach(() => {
    backend = createMemoryBackend();
    clock = Date.parse("2026-12-16T09:00:00Z");
    userId = A;
    ids = 1;
    localStorage.clear();
  });

  describe("enqueue and reads", () => {
    it("assigns client ids, seq order and the time tapped", async () => {
      const q = await makeQueue();
      const first = await q.enqueue({ kind: "observation", projectId: "p1", plantId: "pl1", payload: { v: 1 } });
      clock += 1000;
      const second = await enqueueObs(q, "own-id");
      expect(first.id).toBe("id-1");
      expect(second.id).toBe("own-id");
      expect(second.seq).toBeGreaterThan(first.seq);
      expect(first.createdAt).toBe("2026-12-16T09:00:00.000Z");
      expect(second.createdAt).toBe("2026-12-16T09:00:01.000Z");
      expect((await q.list()).map((i) => i.id)).toEqual(["id-1", "own-id"]);
    });

    it("counts by status and updates the subscribed snapshot", async () => {
      const q = await makeQueue();
      const listener = jest.fn();
      q.subscribe(listener);
      await enqueueObs(q, "o1");
      await enqueueObs(q, "o2");
      await q.markAttention("o2", { code: "x", message: "m" });
      expect(await q.counts()).toEqual({ pending: 1, sending: 0, attention: 1, needsUpdate: 0, corrupt: 0, total: 2 });
      expect(q.getSnapshot().total).toBe(2);
      expect(listener).toHaveBeenCalled();
    });

    it("refuses with nobody signed in", async () => {
      const q = await makeQueue();
      userId = null;
      await expect(enqueueObs(q, "o1")).rejects.toBeInstanceOf(OfflineNoUserError);
      await expect(q.list()).rejects.toBeInstanceOf(OfflineNoUserError);
    });

    it("refuses when the signed-in user is not the store's user", async () => {
      const q = await makeQueue(A);
      userId = B;
      await expect(enqueueObs(q, "o1")).rejects.toBeInstanceOf(OfflineUnavailableError);
    });

    it("a full phone throws OfflineStorageFullError and leaves the queue as it was", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      backend.failNextWrite = true;
      await expect(enqueueObs(q, "o2")).rejects.toBeInstanceOf(OfflineStorageFullError);
      expect((await q.list()).map((i) => i.id)).toEqual(["o1"]);
    });

    it("stores a photo with its blob and removes both when sent", async () => {
      const q = await makeQueue();
      await q.enqueue({ kind: "photo", id: "ph1", projectId: "p1", plantId: "pl1", payload: {}, blob: { bytes: new Uint8Array([1, 2]).buffer, type: "image/jpeg" } });
      expect((await q.list({ kind: "photo" }))[0].blobId).toBe("ph1");
      expect(await q.markSent("ph1")).toBe(true);
      expect(await q.counts()).toMatchObject({ total: 0 });
    });
  });

  describe("photo payload", () => {
    it("updates a photo's own payload (id taken, trait gone) and nothing else", async () => {
      const q = await makeQueue();
      await q.enqueue({ kind: "photo", id: "ph1", projectId: "p1", plantId: "pl1", payload: { photoId: "ph1", takenOn: "2026-12-14", traitId: 7 }, blob: { bytes: new Uint8Array([1]).buffer, type: "image/jpeg" } });
      await q.updatePhotoPayload("ph1", { traitId: null, photoId: "ph2" });
      const [item] = await q.list({ kind: "photo" });
      expect(item).toMatchObject({ id: "ph1", status: "pending", payload: { photoId: "ph2", takenOn: "2026-12-14", traitId: null } });
    });

    it("refuses an observation item", async () => {
      const q = await makeQueue();
      await q.enqueue({ kind: "observation", id: "o1", projectId: "p1", plantId: "pl1", payload: { traitId: 1, value: 4 } });
      expect(await q.updatePhotoPayload("o1", { traitId: null })).toBeNull();
      expect((await q.list())[0].payload).toEqual({ traitId: 1, value: 4 });
    });
  });

  describe("user isolation", () => {
    it("B on the same phone sees, counts and sends nothing of A's", async () => {
      const qa = await makeQueue(A);
      await enqueueObs(qa, "o1");
      userId = B;
      const qb = await makeQueue(B);
      expect(await qb.list()).toEqual([]);
      expect(await qb.counts()).toMatchObject({ total: 0 });
      const sender = jest.fn(ok);
      expect(await qb.processOnce(sender)).toMatchObject({ sent: 0 });
      expect(sender).not.toHaveBeenCalled();
      expect(await qb.markSent("o1")).toBe(false);
      expect(await qb.discard("o1")).toBe(false);
      userId = A;
      expect((await qa.list()).map((i) => i.id)).toEqual(["o1"]);
    });

    it("sign-out and a 401 leave the items; signing in as A again finds them", async () => {
      const qa = await makeQueue(A);
      await enqueueObs(qa, "o1");
      userId = null; // signed out
      await expect(qa.list()).rejects.toBeInstanceOf(OfflineNoUserError);
      userId = A;
      const send401 = jest.fn().mockRejectedValue(httpError(401));
      expect(await qa.processOnce(send401)).toMatchObject({ needsSignIn: true });
      const again = await makeQueue(A);
      expect((await again.list()).map((i) => i.id)).toEqual(["o1"]);
      expect((await again.list())[0].status).toBe("pending");
    });

    it("ignores a record of another user planted in A's database and never sends it", async () => {
      const q = await makeQueue(A);
      putRawQueueRecord(backend, A, { id: "alien", userId: B, v: 1, kind: "observation", status: "pending", seq: 1, payload: {} });
      const sender = jest.fn(ok);
      await q.processOnce(sender);
      expect(sender).not.toHaveBeenCalled();
      expect(await q.counts()).toMatchObject({ total: 0, corrupt: 1 });
    });

    it("keeps a newer-version record untouched and counted as needs update, never sends it", async () => {
      const q = await makeQueue(A);
      putRawQueueRecord(backend, A, { id: "new", userId: A, v: 9, kind: "observation", status: "pending", seq: 1, payload: {} });
      const sender = jest.fn(ok);
      await q.processOnce(sender);
      expect(sender).not.toHaveBeenCalled();
      expect(await q.counts()).toMatchObject({ needsUpdate: 1, total: 0 });
      expect(rawDump(backend)).toContain('"id":"new"');
    });

    it("never writes a token or email into the queue", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      expect(rawDump(backend)).not.toMatch(/token|password|@|bearer/i);
    });
  });

  describe("processOnce", () => {
    it("sends pending observations in seq order and removes them on created/replayed", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await enqueueObs(q, "o2");
      const seen = [];
      const sender = jest.fn(async (batch) => {
        seen.push(batch.map((i) => i.id));
        return { results: [{ clientId: "o1", status: "created" }, { clientId: "o2", status: "replayed" }] };
      });
      expect(await q.processOnce(sender)).toMatchObject({ sent: 2 });
      expect(seen).toEqual([["o1", "o2"]]);
      expect(await q.counts()).toMatchObject({ total: 0 });
    });

    it("does nothing without a sender (PR 6 ships no live loop)", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      expect(await q.processOnce()).toMatchObject({ skipped: "no-sender" });
      expect((await q.list())[0].status).toBe("pending");
    });

    it("never touches photo items (their lane has no queue sender)", async () => {
      const q = await makeQueue();
      await q.enqueue({ kind: "photo", id: "ph1", projectId: "p", plantId: "pl", payload: {} });
      const sender = jest.fn(ok);
      await q.processOnce(sender);
      expect(sender).not.toHaveBeenCalled();
    });

    it("a rejected item goes to attention with its code and is kept", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.processOnce(async () => ({ results: [{ clientId: "o1", status: "rejected", code: "plant_gone", message: "Plant deleted" }] }));
      const [item] = await q.list();
      expect(item).toMatchObject({ status: "attention", lastError: { code: "plant_gone", message: "Plant deleted" } });
    });

    it("keeps the item and backs off on a network error, persisting nextTryAt", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      const sender = jest.fn().mockRejectedValue(new Error("Network Error"));
      expect(await q.processOnce(sender)).toMatchObject({ retried: 1 });
      let [item] = await q.list();
      expect(item).toMatchObject({ status: "pending", attempts: 1, nextTryAt: clock + 5000 });
      // not due yet: not sent again
      await q.processOnce(sender);
      expect(sender).toHaveBeenCalledTimes(1);
      // due after the delay; the second failure waits longer
      clock += 5000;
      await q.processOnce(sender);
      [item] = await q.list();
      expect(item).toMatchObject({ attempts: 2, nextTryAt: clock + 10000 });
    });

    it("resetBackoff (Send now / back online) makes waiting items due again", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.processOnce(jest.fn().mockRejectedValue(new Error("x")));
      await q.resetBackoff();
      const sender = jest.fn(ok);
      await q.processOnce(sender);
      expect(sender).toHaveBeenCalledTimes(1);
    });

    it("honours Retry-After on 429", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.processOnce(jest.fn().mockRejectedValue(httpError(429, { "retry-after": "30" })));
      expect((await q.list())[0].nextTryAt).toBe(clock + 30000);
    });

    it("a 401 stops the pass and changes nothing", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await enqueueObs(q, "o2");
      const sender = jest.fn().mockRejectedValue(httpError(401));
      const summary = await q.processOnce(sender);
      expect(summary.needsSignIn).toBe(true);
      expect(sender).toHaveBeenCalledTimes(1);
      const items = await q.list();
      expect(items.map((i) => [i.status, i.attempts])).toEqual([["pending", 0], ["pending", 0]]);
    });

    it("splits a batch on 400/413 and retries the halves; one bad item goes to attention", async () => {
      const q = await makeQueue();
      for (const id of ["o1", "o2", "o3", "o4"]) await enqueueObs(q, id, { payload: { bad: id === "o3" } });
      const sender = jest.fn(async (batch) => {
        if (batch.some((i) => i.payload.bad)) throw httpError(400);
        return ok(batch);
      });
      const summary = await q.processOnce(sender);
      expect(summary).toMatchObject({ sent: 3, attention: 1 });
      const left = await q.list();
      expect(left).toHaveLength(1);
      expect(left[0]).toMatchObject({ id: "o3", status: "attention", lastError: { code: "invalid_input" } });
    });

    it("404 on the project route goes to attention, not discarded", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.processOnce(jest.fn().mockRejectedValue(httpError(404)));
      expect((await q.list())[0]).toMatchObject({ status: "attention", lastError: { code: "project_unavailable" } });
    });

    it("matches the server's lower-case client id to an upper-case phone id, and keeps the extras", async () => {
      const q = await makeQueue();
      const upper = "3F2504E0-4F89-11D3-9A0C-0305E82C3301";
      await enqueueObs(q, upper);
      const summary = await q.processOnce(async () => ({
        results: [{ clientId: upper.toLowerCase(), status: "created", sameDayCount: 1, clamped: false, observation: { id: 1 } }],
      }));
      expect(summary.sent).toBe(1);
      expect(summary.results[0]).toMatchObject({ id: upper, sameDayCount: 1, clamped: false, observation: { id: 1 } });
      expect(await q.counts()).toMatchObject({ total: 0 });
    });

    it("an item missing from the answer stays pending", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await enqueueObs(q, "o2");
      await q.processOnce(async () => ({ results: [{ clientId: "o1", status: "created" }] }));
      expect((await q.list()).map((i) => [i.id, i.status])).toEqual([["o2", "pending"]]);
    });

    it("keeps the same client id across retries", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      const ids = [];
      const sender = jest.fn(async (batch) => {
        ids.push(batch[0].id);
        if (ids.length < 3) throw new Error("x");
        return ok(batch);
      });
      for (let i = 0; i < 3; i += 1) {
        await q.processOnce(sender);
        clock += BACKOFF_MAX_MS;
      }
      expect(ids).toEqual(["o1", "o1", "o1"]);
    });

    it("aborts without applying the answer when the signed-in user changed mid-send", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      const summary = await q.processOnce(async (batch) => {
        userId = B;
        return ok(batch);
      });
      expect(summary.aborted).toBe(true);
      userId = A;
      expect((await q.list())[0].id).toBe("o1");
    });
  });

  describe("crash recovery and several tabs", () => {
    it("returns expired 'sending' items to pending and leaves live ones", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await enqueueObs(q, "o2");
      const store = await openMemoryStoreForUser(backend, A);
      await store.updateItem("o1", { status: "sending", lockedUntil: clock - 1 });
      await store.updateItem("o2", { status: "sending", lockedUntil: clock + 60000 });
      expect(await q.recoverExpired()).toBe(1);
      expect((await q.list()).map((i) => [i.id, i.status])).toEqual([["o1", "pending"], ["o2", "sending"]]);
    });

    it("processOnce recovers a crashed send first", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      const store = await openMemoryStoreForUser(backend, A);
      await store.updateItem("o1", { status: "sending", lockedUntil: clock - 1 });
      expect(await q.processOnce(async (b) => ok(b))).toMatchObject({ sent: 1 });
    });

    it("two tabs with Web Locks: the second does not send", async () => {
      let held = false;
      const locks = {
        request: jest.fn(async (name, opts, cb) => {
          expect(name).toBe(`sb-sync-${A}`);
          if (held) return cb(null);
          held = true;
          try {
            return await cb({});
          } finally {
            held = false;
          }
        }),
      };
      const tab1 = await makeQueue(A, { locks });
      const tab2 = await makeQueue(A, { locks });
      await enqueueObs(tab1, "o1");
      let release;
      const gate = new Promise((r) => { release = r; });
      const sender1 = jest.fn(async (b) => { await gate; return ok(b); });
      const sender2 = jest.fn(ok);
      const first = tab1.processOnce(sender1);
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
      const second = await tab2.processOnce(sender2);
      expect(second.skipped).toBe("locked");
      expect(sender2).not.toHaveBeenCalled();
      release();
      expect(await first).toMatchObject({ sent: 1 });
    });

    it("without Web Locks the lease row keeps the second tab out", async () => {
      const tab1 = await makeQueue(A, { ownerId: "tab1" });
      const tab2 = await makeQueue(A, { ownerId: "tab2" });
      await enqueueObs(tab1, "o1");
      let release;
      const gate = new Promise((r) => { release = r; });
      const first = tab1.processOnce(async (b) => { await gate; return ok(b); });
      await new Promise((r) => setTimeout(r, 0));
      const sender2 = jest.fn(ok);
      expect((await tab2.processOnce(sender2)).skipped).toBe("locked");
      release();
      await first;
      // lease released: tab2 may now send (nothing left, but it is not locked out)
      expect((await tab2.processOnce(sender2)).skipped).toBeNull();
    });

    it("a double send is harmless: a replayed answer removes the item", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.processOnce(async () => ({ results: [{ clientId: "o1", status: "replayed" }] }));
      expect(await q.counts()).toMatchObject({ total: 0 });
    });

    it("other tabs refresh through the broadcast channel", async () => {
      const posted = [];
      let onmessage;
      const createChannel = () => ({
        postMessage: (m) => posted.push(m),
        close: jest.fn(),
        set onmessage(fn) { onmessage = fn; },
      });
      const q = await makeQueue(A, { createChannel });
      await enqueueObs(q, "o1");
      expect(posted).toEqual([{ type: "changed" }]);
      const store = await openMemoryStoreForUser(backend, A);
      await store.addItem({ id: "from-other-tab", kind: "observation", projectId: "p", plantId: "x", payload: {} });
      onmessage();
      await new Promise((r) => setTimeout(r, 0));
      expect(q.getSnapshot().total).toBe(2);
    });

    it("falls back to a storage ping (a timestamp only) without BroadcastChannel", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      expect(localStorage.getItem("sb-offline-ping")).toBe(String(clock));
      expect(localStorage.getItem("sb-offline-ping")).not.toMatch(new RegExp(A));
    });
  });

  describe("explicit mutations", () => {
    it("discard works only on attention items", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      expect(await q.discard("o1")).toBe(false);
      await q.markAttention("o1", { code: "c", message: "m" });
      expect(await q.discard("o1")).toBe(true);
      expect(await q.counts()).toMatchObject({ total: 0 });
    });

    it("requeue brings an attention item back to pending with a clean slate", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.markAttention("o1", { code: "c", message: "m" });
      await q.requeue("o1");
      expect((await q.list())[0]).toMatchObject({ status: "pending", attempts: 0, lastError: null });
    });

    it("release returns an item to pending with a retry time", async () => {
      const q = await makeQueue();
      await enqueueObs(q, "o1");
      await q.release("o1", { retryAt: clock + 99 });
      expect((await q.list())[0]).toMatchObject({ status: "pending", nextTryAt: clock + 99 });
    });
  });
});
