import { observationSender, toSyncItem } from "./offlineSenders";
import { OfflineStorageFullError, OfflineUnavailableError } from "./offlineStorage";
import { saveObservation, tapTime, valueTextFor } from "./saveObservation";
import { plant, trait } from "../test-utils/pedigreeFixtures";
import { createMemoryBackend, openMemoryStoreForUser } from "../test-utils/memoryOfflineStore";
import { createOfflineQueue } from "./offlineQueue";

jest.mock("../services/serverCalls", () => require("../test-utils/serverCallsMock").mockServerCalls(["createObservations", "syncObservations"]));

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const weight = trait({ id: 1, name: "Fruit weight", unit: "g" });
const vigour = trait({
  id: 2,
  name: "Vigour",
  type: "scale",
  unit: null,
  options: [
    { id: 11, label: "Weak", position: 1 },
    { id: 12, label: "Strong", position: 2 },
  ],
});
const tomato = plant({ plantId: "pl-1", tag: "A-014" });
const draft = (value, extra = {}) => ({ value, date: "2026-12-17", note: "", ...extra });
const base = { userId: A, projectId: "p1", plant: tomato, trait: weight };
const httpError = (status, data) => ({ response: { status, data } });

describe("saveObservation (phone first)", () => {
  it("writes to the queue with the client id and returns queued, online or offline", async () => {
    const enqueue = jest.fn().mockResolvedValue({});
    const send = jest.fn();
    const result = await saveObservation({ ...base, draft: draft("12.5", { note: " ripe " }), enqueue, send });
    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ queued: true, text: "12.5 g" });
    expect(result.clientId).toMatch(/^[0-9a-f-]{36}$/);
    expect(enqueue).toHaveBeenCalledWith({
      kind: "observation",
      id: result.clientId,
      projectId: "p1",
      plantId: "pl-1",
      payload: { traitId: 1, value: 12.5, observedOn: "2026-12-17", note: "ripe", source: "typed" },
      traitName: "Fruit weight",
      plantTag: "A-014",
      valueText: "12.5 g",
    });
  });

  it("keeps the option label in the display text for a scale value", async () => {
    const enqueue = jest.fn().mockResolvedValue({});
    const result = await saveObservation({ ...base, trait: vigour, draft: draft("12"), enqueue });
    expect(result.text).toBe("2 Strong");
    expect(valueTextFor(vigour, draft("11"))).toBe("1 Weak");
  });

  it("storage full: throws, nothing is sent directly, nothing is written", async () => {
    const enqueue = jest.fn().mockRejectedValue(new OfflineStorageFullError());
    const send = jest.fn();
    await expect(saveObservation({ ...base, draft: draft("5"), enqueue, send })).rejects.toBeInstanceOf(OfflineStorageFullError);
    expect(send).not.toHaveBeenCalled();
  });

  it("storage unavailable (never opened): a direct save with the client id, without the 401 redirect", async () => {
    const send = jest.fn().mockResolvedValue([{ id: 77, traitId: 1, value: 5 }]);
    const result = await saveObservation({ ...base, draft: draft("5"), enqueue: null, send });
    expect(result).toMatchObject({ queued: false, text: "5 g", observation: { id: 77 } });
    expect(send).toHaveBeenCalledWith(A, "p1", "pl-1", { items: [expect.objectContaining({ traitId: 1, value: 5, clientId: result.clientId })] }, { skipAuthRedirect: true });
  });

  it("a queue that refuses (another user's store, a closed queue) is rethrown and NEVER sent directly", async () => {
    const send = jest.fn();
    const enqueue = jest.fn().mockRejectedValue(new OfflineUnavailableError("Offline storage belongs to another user."));
    await expect(saveObservation({ ...base, draft: draft("5"), enqueue, send })).rejects.toBeInstanceOf(OfflineUnavailableError);
    expect(send).not.toHaveBeenCalled();
    await expect(saveObservation({ ...base, draft: draft("5"), enqueue: jest.fn().mockRejectedValue(new Error("closed")), send })).rejects.toThrow("closed");
    expect(send).not.toHaveBeenCalled();
  });

  it("a direct save that fails throws the server's error with the client id attached for the retry", async () => {
    const send = jest.fn().mockRejectedValue(httpError(400, { message: "Too big", field: "value" }));
    await expect(saveObservation({ ...base, draft: draft("5"), enqueue: null, send, clientId: "fixed-id" })).rejects.toMatchObject({ clientId: "fixed-id", response: { status: 400 } });
  });

  it("a 404 from the direct save reaches the screen as it is", async () => {
    const send = jest.fn().mockRejectedValue(httpError(404));
    await expect(saveObservation({ ...base, draft: draft("5"), enqueue: null, send })).rejects.toMatchObject({ response: { status: 404 } });
  });

  it("double send: a direct save whose answer was lost, then the same value through the queue, gives ONE value on the server", async () => {
    // A fake server keyed by clientId, like the real one.
    const rows = new Map();
    const serverCreate = (item) => {
      if (!rows.has(item.clientId)) rows.set(item.clientId, { id: rows.size + 1, ...item });
      return rows.get(item.clientId);
    };
    const lostAnswer = jest.fn(async (_u, _p, _pl, { items }) => {
      serverCreate(items[0]);
      throw new Error("Network Error");
    });
    const first = await saveObservation({ ...base, draft: draft("5"), enqueue: null, send: lostAnswer, clientId: "c-1" }).catch((e) => e);
    expect(first.clientId).toBe("c-1");
    expect(rows.size).toBe(1);

    const backend = createMemoryBackend();
    const store = await openMemoryStoreForUser(backend, A);
    const queue = createOfflineQueue({ store, getUserId: () => A });
    await saveObservation({ ...base, draft: draft("5"), clientId: first.clientId, enqueue: (i) => queue.enqueue(i) });
    const sync = jest.fn(async (_u, _p, items) => ({
      results: items.map((i) => {
        const existed = rows.has(i.clientId);
        serverCreate(i);
        return { clientId: i.clientId, status: existed ? "replayed" : "created", observation: rows.get(i.clientId) };
      }),
    }));
    const summary = await queue.processOnce(observationSender(() => ({ userId: A, hasToken: true }), sync));
    expect(summary.sent).toBe(1);
    expect(rows.size).toBe(1);
    expect((await store.getItems()).items).toEqual([]);
  });

  it("another user's queued items are never sent by the signed-in user's sender", async () => {
    const backend = createMemoryBackend();
    const store = await openMemoryStoreForUser(backend, A);
    const queue = createOfflineQueue({ store, getUserId: () => A });
    await saveObservation({ ...base, draft: draft("5"), enqueue: (i) => queue.enqueue(i) });
    const sync = jest.fn();
    const B = "BBBBBBBBBBBBBBBBBBBBBB";
    // The signed-in account is B: a sender asked to send A's item refuses.
    const item = (await store.getItems()).items[0];
    await expect(observationSender(() => ({ userId: B, hasToken: true }), sync)([item])).rejects.toThrow();
    expect(sync).not.toHaveBeenCalled();
    expect(toSyncItem(item)).toMatchObject({ clientId: item.id, plantId: "pl-1" });
  });

  it("tapTime is HH:MM", () => {
    expect(tapTime(new Date(2026, 11, 17, 9, 5).toISOString())).toBe("09:05");
  });
});
