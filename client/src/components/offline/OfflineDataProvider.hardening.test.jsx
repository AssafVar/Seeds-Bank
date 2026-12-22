import React from "react";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { openMemoryStoreForUser, rawDump } from "../../test-utils/memoryOfflineStore";
import { resetPersistenceMemory } from "../../libs/offlineStorage";
import { MAX_FILE_BYTES } from "../../libs/photos";
import { syncObservations } from "../../services/serverCalls";
import { A, B, ageBundle, httpError, makeHarness, obs, okAnswer, seedBundle } from "./offlineDataHarness";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations"]));

const ready = async (h) => {
  await waitFor(() => expect(h.latest.data.ready).toBe(true));
  await h.settle(30);
};
const jpeg = (bytes = [0xff, 0xd8, 0xff, 0xe0]) => {
  const blob = new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
  blob.arrayBuffer = async () => new Uint8Array(bytes).buffer;
  return blob;
};
const photo = (over = {}) => ({ id: "ph1", userId: A, projectId: "p1", plantId: "pl1", tag: "A-014", takenOn: "2026-12-17", traitId: null, blob: jpeg(), ...over });

beforeEach(() => {
  syncObservations.mockReset();
  syncObservations.mockImplementation(okAnswer);
  localStorage.clear();
});
afterEach(() => {
  resetConnectivity();
  resetPersistenceMemory();
  Object.defineProperty(navigator, "storage", { value: undefined, configurable: true });
});

describe("Sign in to send is not sticky (7c m4)", () => {
  it("a 403 that left the token in place is cleared by a different token, but not by the same one", async () => {
    syncObservations.mockRejectedValueOnce(httpError(403)).mockImplementation(okAnswer);
    const h = makeHarness();
    h.latest.expireSession.mockImplementation(() => {}); // the stored token stays (another tab, a stale copy)
    h.show({ userId: A, token: "old" });
    await ready(h);
    await h.enqueue(obs("c1"));
    await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "signin"));
    // the same token again changes nothing
    h.signInAs({ userId: A, token: "old" });
    await h.settle(60);
    expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "signin");
    expect(syncObservations).toHaveBeenCalledTimes(1);
    // a new sign-in (a different token) clears it and sending resumes
    h.signInAs({ userId: A, token: "fresh" });
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
    expect(screen.queryByTestId("sign-in-banner")).not.toBeInTheDocument();
  });

  it("after a user switch the other account starts clean, and A's waiting item is neither shown nor sent as B", async () => {
    syncObservations.mockRejectedValueOnce(httpError(401));
    const h = makeHarness();
    h.show({ userId: A, token: "tokA" });
    await ready(h);
    await h.enqueue(obs("c1"));
    await waitFor(() => expect(screen.getByTestId("sign-in-banner")).toBeInTheDocument());
    syncObservations.mockImplementation(okAnswer);
    h.signInAs({ userId: B, token: "tokB" });
    await h.settle(100);
    expect(screen.queryByTestId("sign-in-banner")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sync-chip")).not.toBeInTheDocument();
    expect(h.latest.data.counts.total).toBe(0);
    expect(syncObservations).toHaveBeenCalledTimes(1); // nothing of A's went out under B's token
    expect((await (await openMemoryStoreForUser(h.backend, A)).getItems()).items.map((i) => i.id)).toEqual(["c1"]);
  });
});

describe("photo persist adapter applies the same checks on write (7c re-check)", () => {
  it("accepts a small JPEG and stores it with the item", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    await act(async () => {
      await h.latest.data.photoStore.persist(photo());
    });
    const store = await openMemoryStoreForUser(h.backend, A);
    const [item] = (await store.getItems({ kind: "photo" })).items;
    expect(item.id).toBe("ph1");
    expect((await store.getBlob(item.blobId)).type).toBe("image/jpeg");
  });

  it("refuses a picture that is not a JPEG by type, by its first bytes, or by size, and stores nothing", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    const { photoStore } = h.latest.data;
    const png = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
    png.arrayBuffer = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
    await expect(photoStore.persist(photo({ id: "a", blob: png }))).rejects.toThrow();
    await expect(photoStore.persist(photo({ id: "b", blob: jpeg([1, 2, 3, 4]) }))).rejects.toThrow(); // says JPEG, is not
    const huge = jpeg();
    Object.defineProperty(huge, "size", { value: MAX_FILE_BYTES + 1 });
    await expect(photoStore.persist(photo({ id: "c", blob: huge }))).rejects.toThrow();
    const empty = new Blob([], { type: "image/jpeg" });
    empty.arrayBuffer = async () => new ArrayBuffer(0);
    await expect(photoStore.persist(photo({ id: "d", blob: empty }))).rejects.toThrow();
    await expect(photoStore.persist(photo({ id: "e", userId: B }))).rejects.toThrow(); // another account's picture
    const store = await openMemoryStoreForUser(h.backend, A);
    expect((await store.getItems()).items).toEqual([]);
    expect(await store.hasData()).toBe(false);
  });
});

describe("prepared copies, sign-out and user switches", () => {
  it("sign-out (Sign out anyway) leaves every copy, item and notice of this account and of others exactly as they were", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    await seedBundle(h.backend, B);
    h.show();
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1"));
    const before = rawDump(h.backend);
    const proceed = jest.fn();
    await act(async () => {
      h.latest.data.confirmSignOut(proceed);
    });
    userEvent.click(await screen.findByRole("button", { name: "Sign out anyway" }));
    expect(proceed).toHaveBeenCalled();
    expect(rawDump(h.backend)).toBe(before);
    expect(await (await openMemoryStoreForUser(h.backend, A)).listBundles()).toHaveLength(1);
    expect(await (await openMemoryStoreForUser(h.backend, B)).listBundles()).toHaveLength(1);
    goOnline();
  });

  it("the 30 day sweep removes only the signed-in user's own old copy; the other account's old copy waits for its own sign-in", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    await seedBundle(h.backend, B);
    ageBundle(h.backend, A, "p1", 7, { savedDays: 40, usedDays: 40 });
    ageBundle(h.backend, B, "p1", 7, { savedDays: 40, usedDays: 40 });
    h.show({ userId: A, token: "tA" });
    await ready(h);
    expect(await (await openMemoryStoreForUser(h.backend, A)).listBundles()).toEqual([]);
    expect(await (await openMemoryStoreForUser(h.backend, B)).listBundles()).toHaveLength(1);
    h.signInAs({ userId: B, token: "tB" });
    await waitFor(async () => expect(await (await openMemoryStoreForUser(h.backend, B)).listBundles()).toEqual([]));
  });

  it("the removal notice survives a reload for its own account only, and Got it removes it for good", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    ageBundle(h.backend, A, "p1", 7, { savedDays: 40, usedDays: 40 });
    const first = h.show({ userId: A, token: "tA" });
    await ready(h);
    expect(await (await openMemoryStoreForUser(h.backend, A)).getRemovalNotices()).toEqual([{ key: "p1:7", projectId: "p1", name: "Spring F3" }]);
    first.unmount();
    // a new page load of the same account still has the notice, and another account has none
    h.show({ userId: A, token: "tA" });
    await ready(h);
    await waitFor(() => expect(h.latest.data.bundleManager.getSnapshot().notices).toHaveLength(1));
    h.signInAs({ userId: B, token: "tB" });
    await ready(h);
    expect(h.latest.data.bundleManager.getSnapshot().notices).toEqual([]);
    h.signInAs({ userId: A, token: "tA" });
    await ready(h);
    await act(async () => {
      await h.latest.data.bundleManager.dismissNotice("p1:7");
    });
    expect(await (await openMemoryStoreForUser(h.backend, A)).getRemovalNotices()).toEqual([]);
  });

  it("a manager left over from the previous user cannot remove the new user's copies", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    await seedBundle(h.backend, B);
    h.show({ userId: A, token: "tA" });
    await ready(h);
    const staleManager = h.latest.data.bundleManager;
    h.signInAs({ userId: B, token: "tB" });
    await ready(h);
    await act(async () => {
      await staleManager.removeAll().catch(() => {});
      await staleManager.remove("p1", 7).catch(() => {});
    });
    expect(await (await openMemoryStoreForUser(h.backend, B)).listBundles()).toHaveLength(1);
  });
});

describe("asking the browser to keep the data", () => {
  it("a phone that already holds data asks once per visit, and a refusal is remembered only in memory", async () => {
    const persist = jest.fn().mockResolvedValue(false);
    Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show();
    await ready(h);
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1));
    expect(Object.keys(localStorage).filter((k) => /persist/i.test(k))).toEqual([]);
  });

  it("an empty phone does not ask", async () => {
    const persist = jest.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });
    const h = makeHarness();
    h.show();
    await ready(h);
    await h.settle(50);
    expect(persist).not.toHaveBeenCalled();
  });
});

describe("Reconnect without a browser online event (the API restarts, navigator.onLine never changes)", () => {
  const realFetch = window.fetch;
  beforeEach(() => {
    // The probe that Send now starts finds the server up.
    window.fetch = jest.fn(async () => ({ status: 200, text: async () => "Healthy" }));
  });
  afterEach(() => {
    window.fetch = realFetch;
  });
  it("a send that failed with no response is sent again at once when the probe sees the server, and by Send now even while the status says offline", async () => {
    syncObservations.mockRejectedValueOnce({ message: "Network Error" }).mockImplementation(okAnswer);
    const h = makeHarness();
    h.show();
    await ready(h);
    await h.enqueue(obs("c1"));
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.latest.data.retryAt).toBeTruthy());
    // The probe found the server down: status is offline and the retry delay is still running.
    goOffline();
    expect(h.latest.data.offline).toBe(true);
    // Send now must not wait for the next probe.
    await act(async () => {
      await h.latest.data.sendNow();
    });
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
  });

  it("the probe succeeding wakes the lane even though a retry delay was running", async () => {
    syncObservations.mockRejectedValueOnce({ message: "Network Error" }).mockImplementation(okAnswer);
    const h = makeHarness();
    h.show();
    await ready(h);
    await h.enqueue(obs("c1"));
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
    goOffline();
    await h.settle(30);
    goOnline();
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
  });
});
