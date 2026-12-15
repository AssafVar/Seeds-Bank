import { act } from "@testing-library/react";
import { BATCH_MAX, DEBOUNCE_MS, MAX_IN_FLIGHT, MAX_PER_MINUTE, createPhotoUrlStore } from "./photoUrlStore";

const ctx = { userId: "u", projectId: "p" };
const ids = (n, from = 0) => Array.from({ length: n }, (_, i) => `photo-${from + i}`);
const answer = (photoIds, ttl = 60000, now = Date.now()) => ({
  items: photoIds.map((photoId) => ({ photoId, url: `https://store/${photoId}`, expiresAt: new Date(now + ttl).toISOString() })),
});
const flushPromises = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });


beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("createPhotoUrlStore", () => {
  it("collects what is on screen for 150 ms and asks once", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => answer(photoIds));
    const store = createPhotoUrlStore({ fetchUrls });
    ids(25).forEach((id) => store.register(ctx, id));
    expect(fetchUrls).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    expect(fetchUrls).toHaveBeenCalledTimes(1);
    expect(fetchUrls).toHaveBeenCalledWith(ctx, ids(25), "thumb");
    expect(store.get(ctx, "thumb", "photo-3")).toMatchObject({ status: "ok", url: "https://store/photo-3" });
  });

  it("sends at most 60 ids a call: 300 plants are 5 calls, never 300", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => answer(photoIds));
    const store = createPhotoUrlStore({ fetchUrls });
    ids(300).forEach((id) => store.register(ctx, id));
    for (let i = 0; i < 10; i += 1) {
      act(() => { jest.advanceTimersByTime(500); });
      await flushPromises();
    }
    expect(fetchUrls.mock.calls.length).toBe(5);
    fetchUrls.mock.calls.forEach(([, photoIds]) => expect(photoIds.length).toBeLessThanOrEqual(BATCH_MAX));
    expect(fetchUrls.mock.calls.flatMap(([, photoIds]) => photoIds)).toHaveLength(300);
  });

  it("keeps two calls in flight at most", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const fetchUrls = jest.fn(async (c, photoIds) => { await gate; return answer(photoIds); });
    const store = createPhotoUrlStore({ fetchUrls });
    ids(240).forEach((id) => store.register(ctx, id));
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    expect(fetchUrls).toHaveBeenCalledTimes(MAX_IN_FLIGHT);
    release();
    await flushPromises();
  });

  it("does not ask twice for an id in flight or a fresh link, and merges lists on screen", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => answer(photoIds));
    const store = createPhotoUrlStore({ fetchUrls });
    store.register(ctx, "a");
    store.register(ctx, "a"); // a second list showing the same plant
    store.register(ctx, "b");
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    expect(fetchUrls.mock.calls[0][1]).toEqual(["a", "b"]);
    store.register(ctx, "a");
    act(() => { jest.advanceTimersByTime(1000); });
    expect(fetchUrls).toHaveBeenCalledTimes(1);
  });

  it("asks again when the held link has under 10 s left", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => answer(photoIds, 8000));
    const store = createPhotoUrlStore({ fetchUrls });
    store.register(ctx, "a");
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    store.register(ctx, "a");
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    expect(fetchUrls).toHaveBeenCalledTimes(2);
  });

  it("drops an id that scrolled away before the call went out", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => answer(photoIds));
    const store = createPhotoUrlStore({ fetchUrls });
    const unregister = store.register(ctx, "a");
    store.register(ctx, "b");
    unregister();
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    expect(fetchUrls.mock.calls[0][1]).toEqual(["b"]);
  });

  it("marks an id the server left out as missing", async () => {
    const fetchUrls = jest.fn(async () => answer(["a"]));
    const store = createPhotoUrlStore({ fetchUrls });
    store.register(ctx, "a");
    store.register(ctx, "gone");
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    expect(store.get(ctx, "thumb", "gone")).toEqual({ status: "missing" });
    expect(store.takeMissing()).toEqual(["gone"]);
    expect(store.takeMissing()).toEqual([]);
  });

  it("pauses on a 429 for Retry-After and then goes on", async () => {
    const fetchUrls = jest.fn()
      .mockRejectedValueOnce({ response: { status: 429, headers: { "retry-after": "20" } } })
      .mockImplementation(async (c, photoIds) => answer(photoIds));
    const store = createPhotoUrlStore({ fetchUrls });
    store.register(ctx, "a");
    act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
    await flushPromises();
    act(() => { jest.advanceTimersByTime(10000); });
    await flushPromises();
    expect(fetchUrls).toHaveBeenCalledTimes(1);
    act(() => { jest.advanceTimersByTime(11000); });
    await flushPromises();
    expect(fetchUrls).toHaveBeenCalledTimes(2);
    expect(store.get(ctx, "thumb", "a").status).toBe("ok");
  });

  it("stays inside 30 calls a minute", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => answer(photoIds, 1000));
    const store = createPhotoUrlStore({ fetchUrls });
    for (let i = 0; i < 40; i += 1) {
      store.register(ctx, `p${i}`);
      act(() => { jest.advanceTimersByTime(DEBOUNCE_MS); });
      await flushPromises();
    }
    expect(fetchUrls.mock.calls.length).toBeLessThanOrEqual(MAX_PER_MINUTE);
  });

  it("gives up on an id after three failures", async () => {
    const fetchUrls = jest.fn().mockRejectedValue({ message: "Network Error" });
    const store = createPhotoUrlStore({ fetchUrls });
    store.register(ctx, "a");
    for (let i = 0; i < 6; i += 1) {
      act(() => { jest.advanceTimersByTime(30000); });
      await flushPromises();
    }
    expect(fetchUrls).toHaveBeenCalledTimes(3);
    expect(store.get(ctx, "thumb", "a")).toEqual({ status: "broken" });
  });

  it("keeps sizes apart and answers the viewer's own request at once", async () => {
    const fetchUrls = jest.fn(async (c, photoIds, size) => ({ items: photoIds.map((photoId) => ({ photoId, url: `${size}/${photoId}`, expiresAt: new Date(Date.now() + 60000).toISOString() })) }));
    const store = createPhotoUrlStore({ fetchUrls });
    const entries = await store.ensure(ctx, ["a", "b"], "display");
    expect(entries.map((e) => e.url)).toEqual(["display/a", "display/b"]);
    expect(store.get(ctx, "thumb", "a")).toBeUndefined();
  });

  it("keeps the same photo id in two projects (or accounts) apart", async () => {
    const fetchUrls = jest.fn(async (c, photoIds) => ({ items: photoIds.map((photoId) => ({ photoId, url: `https://store/${c.projectId}/${photoId}`, expiresAt: new Date(Date.now() + 60000).toISOString() })) }));
    const store = createPhotoUrlStore({ fetchUrls });
    const other = { userId: "u", projectId: "q" };
    await store.ensure(ctx, ["a"], "thumb");
    expect(store.get(other, "thumb", "a")).toBeUndefined();
    await store.ensure(other, ["a"], "thumb");
    expect(fetchUrls).toHaveBeenCalledTimes(2);
    expect(store.get(ctx, "thumb", "a").url).toBe("https://store/p/a");
    expect(store.get(other, "thumb", "a").url).toBe("https://store/q/a");
    expect(store.get({ userId: "v", projectId: "p" }, "thumb", "a")).toBeUndefined();
  });

  it("treats a missing or unreadable expiry as 30 seconds from now", async () => {
    const fetchUrls = jest.fn(async () => ({ items: [{ photoId: "a", url: "https://store/a", expiresAt: "not a date" }, { photoId: "b", url: "https://store/b" }] }));
    const store = createPhotoUrlStore({ fetchUrls, now: () => 1000000 });
    await store.ensure(ctx, ["a", "b"], "thumb");
    expect(store.get(ctx, "thumb", "a").expiresAt).toBe(1030000);
    expect(store.get(ctx, "thumb", "b").expiresAt).toBe(1030000);
    store.seed(ctx, "thumb", "c", "https://store/c", undefined);
    expect(store.get(ctx, "thumb", "c").expiresAt).toBe(1030000);
  });

  it("is empty after clear", async () => {
    const store = createPhotoUrlStore({ fetchUrls: jest.fn(async (c, photoIds) => answer(photoIds)) });
    await store.ensure(ctx, ["a"], "thumb");
    store.clear();
    expect(store.get(ctx, "thumb", "a")).toBeUndefined();
  });
});
