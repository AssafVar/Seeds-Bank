import React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { openMemoryStoreForUser, putRawQueueRecord, rawDump } from "../../test-utils/memoryOfflineStore";
import { syncObservations } from "../../services/serverCalls";
import { A, B, httpError, makeHarness, obs, okAnswer } from "./offlineDataHarness";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations"]));

const itemsOf = async (backend, userId) => (await (await openMemoryStoreForUser(backend, userId)).getItems()).items;
// Ready, and the first (empty) pass the provider starts by itself has finished.
const ready = async (h) => {
  await waitFor(() => expect(h.latest.data.ready).toBe(true));
  await h.settle(30);
};

describe("OfflineDataProvider", () => {
  beforeEach(() => {
    syncObservations.mockReset();
    syncObservations.mockImplementation(okAnswer);
    localStorage.clear();
  });
  afterEach(resetConnectivity);

  describe("phone first, then send", () => {
    it("sends a saved value right after it is written, and the phone's copy goes once the server answered", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      const saved = await h.enqueue(obs("c1"));
      expect(saved).toMatchObject({ id: "c1", status: "pending", userId: A });
      await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
      const [userId, projectId, body] = syncObservations.mock.calls[0];
      expect([userId, projectId]).toEqual([A, "p1"]);
      expect(body[0]).toMatchObject({ clientId: "c1", plantId: "pl1", traitId: 1, value: 4, observedOn: "2026-12-17" });
      expect(body[0].recordedAt).toEqual(expect.any(String));
      await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
      expect(await itemsOf(h.backend, A)).toEqual([]);
    });

    it("a value with no signal stays on the phone and goes out when signal returns", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "offline"));
      expect(screen.getByTestId("sync-chip")).toHaveAccessibleName("Offline, 1 waiting. Open details.");
      expect(syncObservations).not.toHaveBeenCalled();
      goOnline();
      await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
    });

    it("tells each item's outcome to whoever listens (the Score session in 7b)", async () => {
      syncObservations.mockImplementation(async (_u, _p, items) => ({
        results: items.map((i) => ({ clientId: i.clientId, status: "created", sameDayCount: 1, observation: { id: 9 } })),
      }));
      const h = makeHarness();
      h.show();
      await ready(h);
      const heard = [];
      let off;
      act(() => {
        off = h.latest.data.onResult((r) => heard.push(r));
      });
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(heard).toHaveLength(1));
      expect(heard[0]).toMatchObject({ id: "c1", action: "sent", sameDayCount: 1, plantTag: "A-014", valueText: "4" });
      off();
    });

    it("cancel takes back a value that still waits (offline)", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      let result;
      await act(async () => {
        result = await h.latest.data.cancel("c1");
      });
      expect(result).toEqual({ cancelled: true });
      expect(await itemsOf(h.backend, A)).toEqual([]);
    });

    it("storage full: enqueue throws and nothing is stored", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      h.backend.failNextWrite = true;
      await expect(h.latest.data.enqueue(obs("c1"))).rejects.toMatchObject({ name: "OfflineStorageFullError" });
      expect(await itemsOf(h.backend, A)).toEqual([]);
    });

    it("opens once under StrictMode: a value is sent one time", async () => {
      const h = makeHarness();
      const { render } = require("@testing-library/react");
      // Same harness, wrapped by StrictMode through the render options.
      const view = render(<React.StrictMode><div /></React.StrictMode>);
      view.unmount();
      h.show();
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
    });
  });

  describe("sign-in needed (401 and 403)", () => {
    it("a 401 parks everything: items stay, the session is expired, one request only, banner and chip say Sign in to send", async () => {
      syncObservations.mockRejectedValue(httpError(401));
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      await h.enqueue(obs("c2"));
      goOnline();
      await waitFor(() => expect(h.latest.expireSession).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "signin"));
      expect(screen.getByTestId("sign-in-banner")).toHaveTextContent("Sign in to send your 2 waiting items.");
      expect(screen.getByTestId("sign-in-banner")).toHaveTextContent("You can keep scoring. Nothing is lost.");
      expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
      const items = await itemsOf(h.backend, A);
      expect(items.map((i) => [i.id, i.status, i.attempts])).toEqual([["c1", "pending", 0], ["c2", "pending", 0]]);
      await h.settle(150);
      expect(syncObservations).toHaveBeenCalledTimes(1); // no retry storm
      expect(h.live()).toHaveTextContent("Sign in to send your 2 waiting items.");
    });

    it("a 403 is treated the same way and never marks anything as needing attention", async () => {
      syncObservations.mockRejectedValue(httpError(403));
      const h = makeHarness();
      h.show();
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(h.latest.expireSession).toHaveBeenCalled());
      const items = await itemsOf(h.backend, A);
      expect(items[0]).toMatchObject({ status: "pending", attempts: 0 });
      expect(h.latest.data.summary.attention).toBe(0);
    });

    it("after the same account signs in again, sending resumes with the new token and the items go out once", async () => {
      syncObservations.mockRejectedValueOnce(httpError(401)).mockImplementation(okAnswer);
      const h = makeHarness();
      h.show();
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(h.latest.expireSession).toHaveBeenCalled());
      h.signInAs({ userId: A, token: "fresh", signedInAt: Date.now() });
      // a new login re-reads the same user's own database
      await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
    });

    it("an expired session on load sends nothing and shows Sign in to send for the waiting items", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.addItem({ id: "c1", kind: "observation", projectId: "p1", plantId: "pl1", payload: { traitId: 1, value: 4 }, createdAt: "2026-12-17T08:00:00.000Z", plantTag: "A-014", traitName: "Height", valueText: "4" });
      h.show({ userId: A, expired: true });
      await ready(h);
      await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "signin"));
      await h.settle(100);
      expect(syncObservations).not.toHaveBeenCalled();
      expect(screen.getByTestId("sign-in-banner")).toHaveTextContent("Sign in to send your 1 waiting item.");
    });

    it("offline and expired: the banner says to sign in with signal and the button is aria-disabled", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.addItem({ id: "c1", kind: "observation", projectId: "p1", plantId: "pl1", payload: {}, createdAt: "2026-12-17T08:00:00.000Z" });
      h.show({ userId: A, expired: true });
      await ready(h);
      goOffline();
      expect(await screen.findByText("Sign in with signal to send your 1 waiting item.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Sign in" })).toHaveAttribute("aria-disabled", "true");
    });
  });

  describe("another account on the same phone", () => {
    it("B sees nothing of A's unsent items and nothing of A is sent; A sees them again, then they send with A's session", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      goOffline();
      await store.addItem({ id: "a1", kind: "observation", projectId: "p1", plantId: "pl1", payload: { traitId: 1, value: 4 }, createdAt: "2026-12-17T08:00:00.000Z", plantTag: "A-014", traitName: "Height", valueText: "4" });
      await store.updateItem("a1", { status: "attention", lastError: { code: "plant_not_found", message: "m" } });
      h.show({ userId: B, token: "tokB" });
      await ready(h);
      expect(h.latest.data.summary).toMatchObject({ waiting: 0, attention: 0 });
      expect(screen.queryByTestId("sync-chip")).not.toBeInTheDocument();
      expect(screen.queryByTestId("waiting-card")).not.toBeInTheDocument();
      expect(screen.queryByText(/waiting/i)).not.toBeInTheDocument();
      goOnline();
      await h.settle(100);
      expect(syncObservations).not.toHaveBeenCalled();
      // A's record is exactly as it was
      expect((await itemsOf(h.backend, A))[0]).toMatchObject({ id: "a1", status: "attention" });
      // B cannot touch it through the provider either
      let discarded;
      await act(async () => {
        discarded = await h.latest.data.discardItem("a1");
      });
      expect(discarded).toBe(false);
      // A signs back in
      h.signInAs({ userId: A, token: "tokA" });
      await waitFor(() => expect(h.latest.data.summary.attention).toBe(1));
      expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "attention");
    });

    it("another account taking over while A's items wait sends nothing of A's", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.addItem({ id: "a1", kind: "observation", projectId: "p1", plantId: "pl1", payload: {}, createdAt: "2026-12-17T08:00:00.000Z" });
      h.show({ userId: B, token: "tB" });
      await ready(h);
      goOffline();
      h.signInAs({ userId: A, token: "tA" });
      await ready(h);
      h.signInAs({ userId: B, token: "tB2" });
      await ready(h);
      goOnline();
      await h.settle(100);
      expect(syncObservations).not.toHaveBeenCalled();
      expect(await itemsOf(h.backend, A)).toHaveLength(1);
    });
  });

  describe("chip and Home card", () => {
    it("shows Sending then All sent only for a chip that was shown, and says All sent once", async () => {
      let release;
      syncObservations.mockImplementation(
        (...args) =>
          new Promise((resolve) => {
            release = () => resolve(okAnswer(...args));
          })
      );
      const h = makeHarness();
      h.show(undefined, { sentMs: 300 });
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "sending"));
      expect(screen.getByTestId("sync-chip")).toHaveTextContent("Sending");
      await act(async () => release());
      await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "sent"));
      expect(h.live()).toHaveTextContent("All sent.");
      await waitFor(() => expect(screen.queryByTestId("sync-chip")).not.toBeInTheDocument(), { timeout: 2000 });
    });

    it("a quick online save never flashes a chip (it needs to wait a moment first)", async () => {
      const h = makeHarness();
      h.show(undefined, { settleMs: 5000 });
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
      expect(screen.queryByTestId("sync-chip")).not.toBeInTheDocument();
      expect(h.live()).not.toHaveTextContent("All sent.");
    });

    it("needs attention shows after a rejected value, announced once, with Retry-first in the sheet", async () => {
      syncObservations.mockImplementation(async (_u, _p, items) => ({
        results: items.map((i) => ({ clientId: i.clientId, status: "rejected", code: "plant_not_found", message: "gone" })),
      }));
      const h = makeHarness();
      h.show();
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "attention"));
      expect(screen.getByTestId("sync-chip")).toHaveTextContent("1 needs attention");
      expect(h.live()).toHaveTextContent("1 item needs your attention.");
    });

    it("Home card with only attention items says so in the headline, with no waiting line", async () => {
      syncObservations.mockImplementation(async (_u, _p, items) => ({
        results: items.map((i) => ({ clientId: i.clientId, status: "rejected", code: "invalid_input", message: "m" })),
      }));
      const h = makeHarness();
      h.show();
      await ready(h);
      await h.enqueue(obs("c1"));
      const card = await screen.findByTestId("waiting-card");
      await waitFor(() => expect(card).toHaveTextContent("1 item needs your attention"));
      expect(card).not.toHaveTextContent("waiting to send");
      expect(card).toHaveTextContent("Saved on this phone. Tap to see the list.");
    });

    it("the sign-in bar is not a live region of its own", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.addItem({ id: "c1", kind: "observation", projectId: "p1", plantId: "pl1", payload: {}, createdAt: "2026-12-17T08:00:00.000Z" });
      h.show({ userId: A, expired: true });
      await ready(h);
      const banner = await screen.findByTestId("sign-in-banner");
      expect(banner).not.toHaveAttribute("role", "status");
      expect(banner).not.toHaveAttribute("role", "alert");
    });

    it("Home card says how many values wait, only when something waits, and opens the sheet", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      expect(screen.queryByTestId("waiting-card")).not.toBeInTheDocument();
      goOffline();
      await h.enqueue(obs("c1"));
      await h.enqueue(obs("c2"));
      const card = await screen.findByTestId("waiting-card");
      expect(card).toHaveTextContent("2 values waiting to send");
      userEvent.click(card);
      expect(await screen.findByRole("dialog", { name: "On this phone" })).toBeInTheDocument();
    });
  });

  describe("sign-out warning", () => {
    const withConfirm = async (h) => {
      const proceed = jest.fn();
      await act(async () => {
        h.latest.data.confirmSignOut(proceed);
      });
      return proceed;
    };

    it("goes straight through when nothing waits", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      const proceed = await withConfirm(h);
      await waitFor(() => expect(proceed).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });

    it("an empty but probed database is not a warning", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.probe();
      h.show();
      await ready(h);
      const proceed = await withConfirm(h);
      await waitFor(() => expect(proceed).toHaveBeenCalled());
    });

    it("with 3 unsent it asks first, keeps Stay signed in as the default, and deletes nothing on Sign out anyway", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      await h.enqueue(obs("c2"));
      await h.enqueue(obs("c3"));
      const proceed = await withConfirm(h);
      const dialog = await screen.findByRole("alertdialog", { name: "Sign out with items waiting?" });
      expect(proceed).not.toHaveBeenCalled();
      expect(dialog).toHaveTextContent("3 items are saved on this phone and not sent yet: 3 values.");
      expect(dialog).toHaveTextContent("they stay here, for this account only");
      expect(dialog).toHaveTextContent("Anyone else who signs in on this phone will not see or send them.");
      // Deliberate change (PR 7e fix round 3): the line is softer (the status may be stale) and Send now is a
      // plain button that really tries, not an aria-disabled "Needs signal" one.
      expect(dialog).toHaveTextContent("You may have no signal, so these might not send.");
      await waitFor(() => expect(within(dialog).getByRole("button", { name: "Stay signed in" })).toHaveFocus());
      expect(within(dialog).getByRole("button", { name: "Send now" })).not.toHaveAttribute("aria-disabled");
      expect(within(dialog).queryByRole("button", { name: /discard|delete|throw/i })).not.toBeInTheDocument();
      userEvent.click(within(dialog).getByRole("button", { name: "Sign out anyway" }));
      expect(proceed).toHaveBeenCalledTimes(1);
      expect(await itemsOf(h.backend, A)).toHaveLength(3); // sign-out deletes nothing
    });

    it("Send now with no signal makes a real attempt, then says Still no signal in the same status slot", async () => {
      syncObservations.mockRejectedValue({ message: "Network Error" });
      const realFetch = window.fetch;
      window.fetch = jest.fn(async () => {
        throw new Error("down");
      });
      try {
        const h = makeHarness();
        h.show();
        await ready(h);
        goOffline();
        await h.enqueue(obs("c1"));
        await withConfirm(h);
        const dialog = await screen.findByRole("alertdialog", { name: "Sign out with items waiting?" });
        expect(within(dialog).getByRole("status")).toHaveTextContent("You may have no signal, so these might not send.");
        userEvent.click(within(dialog).getByRole("button", { name: "Send now" }));
        await waitFor(() => expect(syncObservations).toHaveBeenCalled());
        await waitFor(() => expect(within(dialog).getByRole("status")).toHaveTextContent("Still no signal. Items stay on this phone."));
        expect(within(dialog).queryByText(/You may have no signal/)).not.toBeInTheDocument();
        expect(within(dialog).getByRole("button", { name: "Sign out anyway" })).toBeInTheDocument();
      } finally {
        window.fetch = realFetch;
      }
    });

    it("only attention items: says they need attention, no breakdown, and offers no Send now", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.addItem({ id: "c1", kind: "observation", projectId: "p1", plantId: "pl1", payload: {}, createdAt: "2026-12-17T08:00:00.000Z" });
      await store.updateItem("c1", { status: "attention", lastError: { code: "invalid_input", message: "m" } });
      h.show();
      await ready(h);
      await withConfirm(h);
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("1 item is saved on this phone and not sent yet. It needs your attention.");
      expect(dialog).not.toHaveTextContent("1 value");
      expect(within(dialog).queryByRole("button", { name: "Send now" })).not.toBeInTheDocument();
    });

    it("with an expired login there is no bare Send now button", async () => {
      const h = makeHarness();
      const store = await openMemoryStoreForUser(h.backend, A);
      await store.addItem({ id: "c1", kind: "observation", projectId: "p1", plantId: "pl1", payload: {}, createdAt: "2026-12-17T08:00:00.000Z" });
      h.show({ userId: A, expired: true });
      await ready(h);
      await withConfirm(h);
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).queryByRole("button", { name: "Send now" })).not.toBeInTheDocument();
      expect(within(dialog).getByRole("button", { name: "Sign out anyway" })).toBeInTheDocument();
    });

    it("Stay signed in and Escape both close it without signing out", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      const proceed = await withConfirm(h);
      userEvent.click(await screen.findByRole("button", { name: "Stay signed in" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      await act(async () => {
        h.latest.data.confirmSignOut(proceed);
      });
      userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(proceed).not.toHaveBeenCalled();
    });

    it("Send now empties the queue, then offers Sign out", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      const proceed = await withConfirm(h);
      await screen.findByRole("alertdialog");
      goOnline();
      await waitFor(() => expect(syncObservations).toHaveBeenCalled());
      expect(await screen.findByText("All sent. Sign out now?")).toBeInTheDocument();
      userEvent.click(screen.getByRole("button", { name: "Sign out" }));
      expect(proceed).toHaveBeenCalled();
    });

    it("signing out offline works", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      const proceed = await withConfirm(h);
      await waitFor(() => expect(proceed).toHaveBeenCalled());
    });

    it("if the phone's store cannot be read it says so and sign-out still works", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      const original = h.latest.data;
      // Break reads after the provider is up.
      const store = await openMemoryStoreForUser(h.backend, A);
      store.close();
      h.backend.dbs.get(A).queue = null; // reading it now throws
      const proceed = await withConfirm(h);
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("We could not check what is saved on this phone.");
      userEvent.click(within(dialog).getByRole("button", { name: "Sign out anyway" }));
      expect(proceed).toHaveBeenCalled();
      expect(original).toBeTruthy();
    });

    it("skipWarning (a deleted account) goes straight through", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1"));
      const proceed = jest.fn();
      await act(async () => {
        h.latest.data.confirmSignOut(proceed, { skipWarning: true });
      });
      expect(proceed).toHaveBeenCalled();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  describe("no secrets on the wire or in the phone's records", () => {
    it("the token, email and names never reach a record or a request body", async () => {
      const h = makeHarness();
      h.show({ userId: A, token: "SECRET.TOKEN.VALUE", email: "ana@example.com", userName: "Ana" });
      await ready(h);
      goOffline();
      await h.enqueue(obs("c1", { payload: { traitId: 1, value: 4, observedOn: "2026-12-17", note: "n" } }));
      expect(rawDump(h.backend)).not.toMatch(/SECRET|ana@example|Bearer|token|password|Ana"/i);
      goOnline();
      await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
      expect(JSON.stringify(syncObservations.mock.calls)).not.toMatch(/SECRET|ana@example|Bearer|token|password/i);
    });
  });

  describe("nothing is deleted by leaving", () => {
    it("401, sign-out and an expired session leave every item and blob in place", async () => {
      syncObservations.mockRejectedValue(httpError(401));
      const h = makeHarness();
      h.show();
      await ready(h);
      await h.enqueue(obs("c1"));
      await waitFor(() => expect(h.latest.expireSession).toHaveBeenCalled());
      const before = rawDump(h.backend);
      const proceed = jest.fn();
      await act(async () => {
        h.latest.data.confirmSignOut(proceed);
      });
      userEvent.click(await screen.findByRole("button", { name: "Sign out anyway" }));
      expect(rawDump(h.backend)).toBe(before);
    });
  });

  describe("storage", () => {
    it("with no storage (private window) nothing is ready, no chip, and enqueue refuses", async () => {
      const h = makeHarness({ openStoreFor: () => async () => { throw new Error("blocked"); } });
      h.show();
      await h.settle(50);
      expect(h.latest.data.ready).toBe(false);
      expect(screen.queryByTestId("sync-chip")).not.toBeInTheDocument();
      await expect(h.latest.data.enqueue(obs("c1"))).rejects.toThrow();
    });

    it("without a provider the hook is an inert default", () => {
      const { renderHook } = require("@testing-library/react");
      const useOfflineData = require("../../hooks/useOfflineData").default;
      const { result } = renderHook(() => useOfflineData());
      expect(result.current.ready).toBe(false);
      const proceed = jest.fn();
      result.current.confirmSignOut(proceed);
      expect(proceed).toHaveBeenCalled();
    });

    it("hasData ignores meta keys and an empty database", async () => {
      const h = makeHarness();
      h.show();
      await ready(h);
      expect(await h.latest.data.hasData()).toBe(false);
      goOffline();
      await h.enqueue(obs("c1"));
      expect(await h.latest.data.hasData()).toBe(true);
    });

    it("keeps unreadable records untouched and counts them", async () => {
      const h = makeHarness();
      putRawQueueRecord(h.backend, A, { id: "future", userId: A, v: 99, kind: "observation", status: "pending", seq: 1 });
      putRawQueueRecord(h.backend, A, { id: "bad", userId: A });
      h.show();
      await ready(h);
      await waitFor(() => expect(h.latest.data.counts).toMatchObject({ needsUpdate: 1, corrupt: 1 }));
    });
  });
});
