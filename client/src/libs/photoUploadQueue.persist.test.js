import { act } from "@testing-library/react";
import { MAX_PARK_RECHECKS, PARKED_RECHECK_MAX_MS, PARKED_RECHECK_MS, createUploadQueue } from "./photoUploadQueue";

const ctx = { userId: "u1", projectId: "p1", plantId: "pl-1", tag: "A-014", traitId: 7 };
const file = () => new File(["x"], "a.jpg", { type: "image/jpeg" });
const blob = new Blob(["x"], { type: "image/jpeg" });
blob.arrayBuffer = async () => new Uint8Array([120]).buffer; // resolves at once, also under fake timers
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const http = (status, data = {}) => ({ response: { status, data, headers: {} } });

const fakeStore = (over = {}) => ({
  persist: jest.fn().mockResolvedValue({}),
  markSent: jest.fn().mockResolvedValue(true),
  markAttention: jest.fn().mockResolvedValue({}),
  requeue: jest.fn().mockResolvedValue({}),
  discard: jest.fn().mockResolvedValue(true),
  update: jest.fn().mockResolvedValue({}),
  ...over,
});

const make = (over = {}) => {
  let n = 0;
  return createUploadQueue({
    upload: jest.fn().mockResolvedValue({ photoId: "x" }),
    prepare: jest.fn(async () => ({ blob, width: 1, height: 1 })),
    toPreview: jest.fn(async () => "data:preview"),
    newId: () => `id-${(n += 1)}`,
    today: () => "2026-12-15",
    ...over,
  });
};

const record = (over = {}) => ({
  id: "ph1",
  userId: "u1",
  projectId: "p1",
  plantId: "pl-1",
  plantTag: "A-014",
  status: "pending",
  payload: { photoId: "ph1", takenOn: "2026-12-14", traitId: 7 },
  blob: { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer, type: "image/jpeg" },
  ...over,
});

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("persisting a prepared picture", () => {
  it("writes only the shrunk picture, drops the original file, and marks the item sent after the server has it", async () => {
    const store = fakeStore();
    const upload = jest.fn().mockResolvedValue({ photoId: "id-1" });
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(store.persist).toHaveBeenCalledTimes(1);
    const saved = store.persist.mock.calls[0][0];
    expect(saved).toMatchObject({ id: "id-1", userId: "u1", projectId: "p1", plantId: "pl-1", tag: "A-014", takenOn: "2026-12-15", traitId: 7 });
    expect(saved.blob).toBe(blob);
    expect(saved.bytes).toBeUndefined();
    expect(saved.file).toBeUndefined();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(store.markSent).toHaveBeenCalledWith("id-1");
    expect(queue.getAll()).toEqual([]);
  });

  it("keeps no original file on the tile once the picture is prepared", async () => {
    const queue = make({ store: fakeStore(), gate: () => false });
    queue.add(ctx, [file()]);
    await settle();
    const [tile] = queue.getAll();
    expect(tile.file).toBeNull();
    expect(tile.blob).toBe(blob);
    expect(tile.persisted).toBe(true);
  });

  it("shows the tile as queued (Waiting to upload) while the gate is shut, and sends nothing", async () => {
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ store: fakeStore(), gate: () => false, upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(queue.getAll()[0]).toMatchObject({ status: "queued", persisted: true });
    act(() => { jest.advanceTimersByTime(120000); });
    await settle();
    expect(upload).not.toHaveBeenCalled();
  });

  it("burns no retry while the gate is shut, and sends once it opens", async () => {
    let open = false;
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ store: fakeStore(), gate: () => open, upload });
    queue.add(ctx, [file()]);
    await settle();
    queue.wake();
    await settle();
    expect(queue.getAll()[0]).toMatchObject({ status: "queued", attempt: 0 });
    open = true;
    queue.wake();
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(queue.getAll()).toEqual([]);
  });

  it("a gate that shuts after a tile is ready puts it back to queued before any send", async () => {
    let open = true;
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ store: fakeStore(), gate: () => open, upload });
    queue.add(ctx, [file(), file()]);
    await act(async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); });
    open = false;
    await act(async () => { jest.advanceTimersByTime(MIN_GAP); });
    await settle();
    expect(queue.getAll().every((t) => t.status === "queued" || t.status === "uploading")).toBe(true);
    expect(queue.getAll().every((t) => t.attempt === 0)).toBe(true);
  });

  it("Phone is full: nothing is stored, the tile fails with that wording, Retry writes again", async () => {
    const full = Object.assign(new Error("full"), { name: "OfflineStorageFullError" });
    const store = fakeStore({ persist: jest.fn().mockRejectedValueOnce(full).mockResolvedValue({}) });
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await settle();
    const [tile] = queue.getAll();
    expect(tile).toMatchObject({ status: "failed", key: "phone_full", short: "Phone is full", retry: true, persisted: false });
    expect(upload).not.toHaveBeenCalled();
    expect(store.markAttention).not.toHaveBeenCalled();
    queue.retry(tile.id);
    await act(async () => { jest.advanceTimersByTime(4000); });
    await settle();
    expect(store.persist).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("when the phone cannot keep data at all, the picture still goes out from memory", async () => {
    const store = fakeStore({ persist: jest.fn().mockRejectedValue(new Error("closed")) });
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(store.markSent).not.toHaveBeenCalled();
  });
});

describe("failures of a picture kept on the phone", () => {
  it("a final failure marks the item as needing attention and the tile stays until Remove, which discards it", async () => {
    const store = fakeStore();
    const upload = jest.fn().mockRejectedValue(http(413, { code: "file_too_large" }));
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(store.markAttention).toHaveBeenCalledWith("id-1", expect.objectContaining({ code: "file_too_large" }));
    expect(queue.getAll()[0].status).toBe("failed");
    expect(store.discard).not.toHaveBeenCalled();
    queue.remove("id-1");
    expect(queue.getAll()).toEqual([]);
    expect(store.discard).toHaveBeenCalledWith("id-1");
  });

  it("a full plant keeps its tile (no automatic removal) when the picture is on the phone", async () => {
    const store = fakeStore();
    const queue = make({ store, upload: jest.fn().mockRejectedValue(http(409, { code: "photo_limit" })) });
    queue.add(ctx, [file()]);
    await settle();
    act(() => { jest.advanceTimersByTime(60000); });
    expect(queue.getAll()).toHaveLength(1);
    expect(store.discard).not.toHaveBeenCalled();
  });

  it("Retry on a failed kept picture puts the item back to waiting and sends it", async () => {
    const store = fakeStore();
    const upload = jest.fn().mockRejectedValueOnce(http(503, { code: "uploads_disabled" })).mockResolvedValue({});
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await settle();
    queue.retry("id-1");
    await act(async () => { jest.advanceTimersByTime(4000); });
    await settle();
    expect(store.requeue).toHaveBeenCalledWith("id-1");
    expect(upload).toHaveBeenCalledTimes(2);
    expect(store.markSent).toHaveBeenCalledWith("id-1");
  });

  it("no answer at all: the picture goes back to queued with no retry used", async () => {
    const upload = jest.fn().mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue({});
    const queue = make({ store: fakeStore(), upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(queue.getAll()[0]).toMatchObject({ status: "queued", attempt: 0 });
    await act(async () => { jest.advanceTimersByTime(PARKED_RECHECK_MS); });
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(queue.getAll()).toEqual([]);
  });

  it("401 and 403 keep the picture queued, count nothing, call onAuth, and send nothing more until wake", async () => {
    for (const status of [401, 403]) {
      const store = fakeStore();
      const upload = jest.fn().mockRejectedValue(http(status));
      const onAuth = jest.fn();
      const queue = make({ store, upload, onAuth });
      queue.add(ctx, [file()]);
      await settle();
      expect(onAuth).toHaveBeenCalledWith(status === 401 ? "unauthorized" : "forbidden");
      expect(queue.getAll()[0]).toMatchObject({ status: "queued", attempt: 0, persisted: true });
      expect(store.markAttention).not.toHaveBeenCalled();
      expect(store.discard).not.toHaveBeenCalled();
      expect(upload).toHaveBeenCalledTimes(1);
      queue.dispose();
    }
  });

  it("without an owner for the sign-in, a 401 fails the tile as before", async () => {
    const queue = make({ upload: jest.fn().mockRejectedValue(http(401)) });
    queue.add(ctx, [file()]);
    await settle();
    expect(queue.getAll()[0].status).toBe("failed");
  });

  it("if the new photo id cannot be written to the phone, nothing is sent with it: the picture needs attention", async () => {
    const store = fakeStore({ update: jest.fn().mockRejectedValue(new Error("closed")) });
    const upload = jest.fn().mockRejectedValue(http(409, { code: "photo_id_conflict" }));
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await settle();
    act(() => { jest.advanceTimersByTime(30000); });
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(queue.getAll()[0]).toMatchObject({ id: "id-1", status: "failed", key: "photo_id_conflict" });
    expect(store.markAttention).toHaveBeenCalledWith("id-1", expect.objectContaining({ code: "photo_id_conflict" }));
  });

  it("the new photo id and a dropped trait are written to the item", async () => {
    const store = fakeStore();
    const upload = jest.fn().mockRejectedValueOnce(http(409, { code: "photo_id_conflict" })).mockRejectedValueOnce(http(404, { code: "trait_archived" })).mockResolvedValue({});
    const queue = make({ store, upload });
    queue.add(ctx, [file()]);
    await act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });
    await act(async () => { jest.advanceTimersByTime(4000); });
    await settle();
    await act(async () => { jest.advanceTimersByTime(4000); });
    await settle();
    expect(store.update).toHaveBeenCalledWith("id-1", { photoId: "id-2" });
    expect(store.update).toHaveBeenCalledWith("id-1", { traitId: null });
    expect(upload.mock.calls[2][1]).toMatchObject({ photoId: "id-2", traitId: null });
    expect(store.markSent).toHaveBeenCalledWith("id-1");
  });
});

describe("what leaves the phone, and what never does", () => {
  it("dispose (sign-out, another account) and a tile of another user never discard what the phone holds", async () => {
    const store = fakeStore();
    const queue = make({ store, gate: () => false });
    queue.add(ctx, [file()]);
    await settle();
    queue.dispose();
    expect(store.discard).not.toHaveBeenCalled();
    expect(store.markSent).not.toHaveBeenCalled();

    const store2 = fakeStore();
    const q2 = make({ store: store2, getUserId: () => "u2" });
    q2.add(ctx, [file()]);
    await settle();
    expect(q2.getAll()).toEqual([]);
    expect(store2.discard).not.toHaveBeenCalled();
  });

  it("removed while still being written: the copy on the phone goes with it", async () => {
    let release;
    const store = fakeStore({ persist: jest.fn(() => new Promise((r) => { release = r; })) });
    const queue = make({ store });
    queue.add(ctx, [file()]);
    await settle();
    queue.remove("id-1");
    release({});
    await settle();
    expect(store.discard).toHaveBeenCalledWith("id-1");
  });
});

describe("restore", () => {
  it("brings back a waiting picture as a queued tile with its preview, and a failed one as a failed tile", async () => {
    const queue = make({ gate: () => false, getUserId: () => "u1", store: fakeStore() });
    const result = await queue.restore([record(), record({ id: "ph2", payload: { photoId: "ph2", takenOn: "2026-12-14" }, status: "attention", lastError: { code: "photo_limit" } })]);
    await settle();
    expect(result).toEqual({ restored: 2, skipped: 0 });
    const [a, b] = queue.getAll();
    expect(a).toMatchObject({ id: "ph1", storeId: "ph1", status: "queued", preview: "data:preview", tag: "A-014", takenOn: "2026-12-14", traitId: 7, persisted: true, session: null });
    expect(b).toMatchObject({ id: "ph2", status: "failed", key: "photo_limit", short: "Plant is full" });
    expect(queue.tilesFor("p1", "pl-1")).toHaveLength(2);
  });

  it("sends a restored picture with its stored photo id once the gate is open", async () => {
    const upload = jest.fn().mockResolvedValue({});
    const store = fakeStore();
    const queue = make({ upload, store, getUserId: () => "u1" });
    await queue.restore([record()]);
    await settle();
    expect(upload).toHaveBeenCalledWith({ userId: "u1", projectId: "p1", plantId: "pl-1" }, expect.objectContaining({ photoId: "ph1", takenOn: "2026-12-14", traitId: 7 }), expect.anything());
    expect(upload.mock.calls[0][1].file.type).toBe("image/jpeg");
    expect(store.markSent).toHaveBeenCalledWith("ph1");
  });

  it("refuses records of another user, whatever the store handed over", async () => {
    const upload = jest.fn();
    const queue = make({ upload, getUserId: () => "u2", gate: () => true });
    const result = await queue.restore([record(), record({ id: "ph9", userId: "u3" })]);
    await settle();
    expect(result).toEqual({ restored: 0, skipped: 2 });
    expect(queue.getAll()).toEqual([]);
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses nothing-signed-in", async () => {
    const queue = make({ getUserId: () => null });
    expect(await queue.restore([record()])).toEqual({ restored: 0, skipped: 1 });
  });

  it("skips a blob that is not a JPEG, is empty or is over the size cap, and a record with no blob", async () => {
    const queue = make({ getUserId: () => "u1", gate: () => false });
    const big = new ArrayBuffer(8 * 1024 * 1024 + 1);
    const result = await queue.restore([
      record({ id: "a", blob: { bytes: new Uint8Array([1]).buffer, type: "image/png" } }),
      record({ id: "b", blob: { bytes: new ArrayBuffer(0), type: "image/jpeg" } }),
      record({ id: "c", blob: { bytes: big, type: "image/jpeg" } }),
      record({ id: "d", blob: null }),
    ]);
    expect(result).toEqual({ restored: 0, skipped: 4 });
    expect(queue.getAll()).toEqual([]);
  });

  it("skips a blob whose bytes are not a JPEG even when it says image/jpeg", async () => {
    const queue = make({ getUserId: () => "u1", gate: () => false });
    const result = await queue.restore([record({ blob: { bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer, type: "image/jpeg" } })]);
    expect(result).toEqual({ restored: 0, skipped: 1 });
    expect(queue.getAll()).toEqual([]);
  });

  it("restoring twice does not double a tile", async () => {
    const queue = make({ getUserId: () => "u1", gate: () => false });
    await queue.restore([record()]);
    await queue.restore([record()]);
    expect(queue.getAll()).toHaveLength(1);
  });
});

const MIN_GAP = 3000;

describe("the parked loop is capped (7c m1)", () => {
  it("looks again a few times, a little later each time, then waits for a real event", async () => {
    const upload = jest.fn().mockRejectedValue({ code: "ERR_NETWORK" }); // no answer at all
    const store = fakeStore();
    const queue = make({ store, upload, gate: () => true, now: () => Date.now() });
    queue.add(ctx, [file()]);
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    let delay = PARKED_RECHECK_MS / 2;
    for (let i = 1; i <= MAX_PARK_RECHECKS; i += 1) {
      const wait = delay;
      await act(async () => {
        jest.advanceTimersByTime(wait - 1);
      });
      expect(upload).toHaveBeenCalledTimes(i); // not before the wait is over
      await act(async () => {
        jest.advanceTimersByTime(1 + 3000);
      });
      await settle();
      expect(upload).toHaveBeenCalledTimes(i + 1);
      delay = Math.min(PARKED_RECHECK_MAX_MS, delay * 2);
    }
    // the allowance is used up: time alone no longer sends
    await act(async () => {
      jest.advanceTimersByTime(PARKED_RECHECK_MAX_MS * 3);
    });
    await settle();
    expect(upload).toHaveBeenCalledTimes(MAX_PARK_RECHECKS + 1);
    // a real event (signal back, a sign-in, Send now) gives it back
    upload.mockResolvedValueOnce({ photoId: "id-1" });
    await act(async () => {
      queue.wake();
    });
    await settle();
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });
    await settle();
    expect(upload).toHaveBeenCalledTimes(MAX_PARK_RECHECKS + 2);
    expect(store.markSent).toHaveBeenCalledWith("id-1");
  });

  it("a sign-in answer (401) parks the same way and never counts a retry", async () => {
    const upload = jest.fn().mockRejectedValue(http(401));
    const onAuth = jest.fn();
    const queue = make({ store: fakeStore(), upload, onAuth, gate: () => true });
    queue.add(ctx, [file()]);
    await settle();
    expect(onAuth).toHaveBeenCalledWith("unauthorized");
    expect(queue.getAll()[0]).toMatchObject({ status: "queued", attempt: 0 });
  });
});

describe("a damaged stored picture with no tile (7c m7)", () => {
  it("is moved to attention so the sync sheet lists it and it can be discarded, and is not shown or sent", async () => {
    const store = fakeStore();
    const upload = jest.fn();
    const queue = make({ store, upload, getUserId: () => "u1", gate: () => false });
    const bad = record({ id: "bad", payload: { photoId: "bad" }, blob: { bytes: new Uint8Array([1, 2, 3, 4]).buffer, type: "image/jpeg" } });
    const empty = record({ id: "empty", payload: { photoId: "empty" }, blob: null });
    const result = await queue.restore([bad, empty, record()]);
    expect(result).toEqual({ restored: 1, skipped: 2 });
    expect(store.markAttention).toHaveBeenCalledWith("bad", { code: "damaged", message: expect.any(String) });
    expect(store.markAttention).toHaveBeenCalledWith("empty", { code: "damaged", message: expect.any(String) });
    expect(queue.getAll().map((t) => t.storeId)).toEqual(["ph1"]);
    expect(upload).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ photoId: "bad" }), expect.anything());
  });

  it("does not touch a damaged one that is already in attention, nor another user's record", async () => {
    const store = fakeStore();
    const queue = make({ store, getUserId: () => "u1" });
    await queue.restore([
      record({ id: "old", status: "attention", blob: null }),
      record({ id: "theirs", userId: "u2", blob: null }),
    ]);
    expect(store.markAttention).not.toHaveBeenCalled();
    expect(queue.getAll()).toEqual([]);
  });
});

describe("restore leaves another user's damaged record alone (7e)", () => {
  it("a foreign-user record with a bad blob is neither marked attention nor touched", async () => {
    const store = fakeStore();
    const queue = make({ store, getUserId: () => "u1", gate: () => false });
    const result = await queue.restore([record({ id: "theirs", userId: "u2", blob: { bytes: new Uint8Array([1, 2, 3]).buffer, type: "image/jpeg" } })]);
    expect(result.restored).toBe(0);
    expect(store.markAttention).not.toHaveBeenCalled();
    expect(store.discard).not.toHaveBeenCalled();
    expect(queue.getAll()).toEqual([]);
  });
});
