import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { openMemoryStoreForUser, putRawQueueRecord } from "../../test-utils/memoryOfflineStore";
import { syncObservations } from "../../services/serverCalls";
import { A, httpError, makeHarness, obs, okAnswer } from "./offlineDataHarness";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations"]));

const ready = async (h) => {
  await waitFor(() => expect(h.latest.data.ready).toBe(true));
  await h.settle(30);
};
const seed = async (h, id, extra = {}, patch) => {
  const store = await openMemoryStoreForUser(h.backend, A);
  await store.addItem({ id, kind: "observation", projectId: "p1", plantId: `pl-${id}`, payload: { traitId: 1, value: 4 }, createdAt: new Date(2026, 11, 17, 14, 5).toISOString(), plantTag: "A-014", traitName: "Height", valueText: "4", ...extra });
  if (patch) await store.updateItem(id, patch);
  store.close();
};
const openSheet = async (h) => {
  await act(async () => h.latest.data.openSheet());
  return screen.findByRole("dialog", { name: "On this phone" });
};

describe("SyncSheet", () => {
  const realFetch = window.fetch;
  beforeEach(() => {
    // Send now starts a probe of the server; here it finds the server up.
    window.fetch = jest.fn(async () => ({ status: 200, text: async () => "Healthy" }));
    syncObservations.mockReset();
    syncObservations.mockImplementation(okAnswer);
  });
  afterEach(() => {
    window.fetch = realFetch;
    resetConnectivity();
  });

  it("says nothing waits when nothing does", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    const sheet = await openSheet(h);
    expect(within(sheet).getByText("Nothing waiting on this phone.")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Send now" })).not.toBeInTheDocument();
  });

  it("offline: the status explains, lists the waiting value with its tap time, and Send now stays usable and tries at once", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1", { plantTag: "A-014", traitName: "Height", valueText: "33 cm" }));
    const sheet = await openSheet(h);
    expect(within(sheet).getByText("No signal right now, so they cannot be sent yet.")).toBeInTheDocument();
    expect(within(sheet).getByText("1 item is safe on this phone and will send when you are back online.")).toBeInTheDocument();
    expect(within(sheet).getByText("1 value")).toBeInTheDocument();
    const heading = within(sheet).getByRole("heading", { name: "Waiting to send (1)" });
    expect(heading).toBeInTheDocument();
    const row = within(sheet).getByTestId("sync-row");
    expect(row).toHaveTextContent("A-014");
    expect(row).toHaveTextContent("Height");
    expect(row).toHaveTextContent("33 cm");
    expect(row).toHaveTextContent(/Tapped \d\d:\d\d/);
    expect(row).toHaveTextContent("Waiting for signal");
    // The shown status can be stale (the API may be back while the next probe is a minute away),
    // so Send now is never blocked: it makes a real attempt at once.
    const send = within(sheet).getByRole("button", { name: "Send now" });
    expect(send).not.toHaveAttribute("aria-disabled");
    expect(within(sheet).queryByText("Needs signal")).not.toBeInTheDocument();
    expect(syncObservations).not.toHaveBeenCalled();
    userEvent.click(send);
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
  });

  it("Send now with no signal and nothing sent says Still no signal under the button (no toast), then clears itself", async () => {
    syncObservations.mockRejectedValue({ message: "Network Error" });
    window.fetch = jest.fn(async () => {
      throw new Error("down");
    });
    const h = makeHarness();
    h.show();
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1"));
    const sheet = await openSheet(h);
    userEvent.click(within(sheet).getByRole("button", { name: "Send now" }));
    const note = await within(sheet).findByText("Still no signal. Items stay on this phone.");
    expect(note).toHaveAttribute("role", "status");
    expect(screen.queryByText("Needs signal. Your items stay on this phone.")).not.toBeInTheDocument();
    await waitFor(() => expect(within(sheet).queryByText("Still no signal. Items stay on this phone.")).not.toBeInTheDocument(), { timeout: 8000 });
  }, 15000);

  it("Send now where the server answers 5xx (a gateway with the backend down) also says Still no signal, even if the status reads online", async () => {
    syncObservations.mockRejectedValue(httpError(500));
    const h = makeHarness();
    h.show();
    await ready(h);
    await h.enqueue(obs("c1"));
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
    const sheet = await openSheet(h);
    userEvent.click(within(sheet).getByRole("button", { name: "Send now" }));
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(2));
    expect(await within(sheet).findByText("Still no signal. Items stay on this phone.")).toHaveAttribute("role", "status");
  });

  it("Send now that sends something shows no still-no-signal message", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1"));
    const sheet = await openSheet(h);
    userEvent.click(within(sheet).getByRole("button", { name: "Send now" }));
    await waitFor(() => expect(syncObservations).toHaveBeenCalled());
    await h.settle(60);
    expect(screen.queryByText("Still no signal. Items stay on this phone.")).not.toBeInTheDocument();
  });

  it("a retry delay says when it will try again, and Send now tries at once", async () => {
    syncObservations.mockRejectedValueOnce(httpError(503)).mockImplementation(okAnswer);
    const h = makeHarness();
    h.show();
    await ready(h);
    await h.enqueue(obs("c1"));
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(h.latest.data.retryAt).toBeTruthy());
    const sheet = await openSheet(h);
    expect(await within(sheet).findByText(/The last try did not go through\. Trying again in \d+ min\./)).toBeInTheDocument();
    userEvent.click(within(sheet).getByRole("button", { name: "Send now" }));
    await waitFor(() => expect(syncObservations).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.latest.data.summary.waiting).toBe(0));
  });

  it("Needs your attention: reason in plain words, Retry first, and Retry puts it back with its original tap time", async () => {
    const h = makeHarness();
    await seed(h, "c1", {}, { status: "attention", lastError: { code: "plant_not_found", message: "internal text" } });
    h.show();
    await ready(h);
    goOffline();
    const sheet = await openSheet(h);
    const heading = within(sheet).getByRole("heading", { name: "Needs your attention (1)" });
    expect(heading).toBeInTheDocument();
    expect(within(sheet).getByText("These were not sent. Nothing was lost: the original value is shown.")).toBeInTheDocument();
    expect(within(sheet).getByText("This plant is no longer in the project.")).toBeInTheDocument();
    expect(within(sheet).queryByText("internal text")).not.toBeInTheDocument();
    const buttons = within(sheet).getAllByRole("button").map((b) => b.getAttribute("aria-label")).filter(Boolean);
    expect(buttons.indexOf("Retry Height 4 for A-014")).toBeLessThan(buttons.indexOf("Discard Height 4 for A-014"));
    const store = await openMemoryStoreForUser(h.backend, A);
    const tapped = (await store.getItem("c1")).createdAt;
    userEvent.click(within(sheet).getByRole("button", { name: "Retry Height 4 for A-014" }));
    await waitFor(() => expect(h.latest.data.summary).toMatchObject({ attention: 0, waiting: 1 }));
    expect((await store.getItem("c1")).createdAt).toBe(tapped);
    expect(h.live()).toHaveTextContent("Queued again. It will send when you have signal.");
  });

  it("Discard asks first, Keep is the focused default, Keep and Escape delete nothing, Discard deletes only that item", async () => {
    const h = makeHarness();
    await seed(h, "c1", {}, { status: "attention", lastError: { code: "invalid_input", message: "m" } });
    await seed(h, "c2", { plantTag: "B-002" }, { status: "attention", lastError: { code: "invalid_input", message: "m" } });
    h.show();
    await ready(h);
    const sheet = await openSheet(h);
    userEvent.click(within(sheet).getByRole("button", { name: "Discard Height 4 for A-014" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Discard this value?" });
    expect(confirm).toHaveTextContent("Height 4 for A-014 was never sent. It will be deleted from this phone. This cannot be undone. The plant's earlier values are not touched.");
    await waitFor(() => expect(within(confirm).getByRole("button", { name: "Keep" })).toHaveFocus());
    userEvent.click(within(confirm).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(h.latest.data.summary.attention).toBe(2);
    userEvent.click(within(sheet).getByRole("button", { name: "Discard Height 4 for A-014" }));
    await screen.findByRole("alertdialog");
    userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(h.latest.data.summary.attention).toBe(2);
    userEvent.click(within(sheet).getByRole("button", { name: "Discard Height 4 for A-014" }));
    userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(h.latest.data.summary.attention).toBe(1));
    const store = await openMemoryStoreForUser(h.backend, A);
    expect((await store.getItems()).items.map((i) => i.id)).toEqual(["c2"]);
    expect(h.live()).toHaveTextContent("Discarded. Nothing else changed.");
  });

  it("there is no way to discard a value that is still waiting, and no bulk discard", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1"));
    const sheet = await openSheet(h);
    expect(within(sheet).queryByRole("button", { name: /discard/i })).not.toBeInTheDocument();
  });

  it("renders hostile text from the phone's store as plain text", async () => {
    const h = makeHarness();
    await seed(h, "c1", { plantTag: "<img src=x onerror=alert(1)>", traitName: "<b>bold</b>", valueText: "<script>x</script>" }, { status: "attention", lastError: { code: "<img src=x onerror=alert(2)>", message: "<i>hi</i>" } });
    h.show();
    await ready(h);
    const sheet = await openSheet(h);
    expect(within(sheet).queryByRole("img")).not.toBeInTheDocument();
    expect(within(sheet).queryByText("bold")).not.toBeInTheDocument(); // the tags are shown, not applied
    expect(within(sheet).getByText("<b>bold</b>")).toBeInTheDocument();
    expect(within(sheet).getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(within(sheet).getByText("<script>x</script>")).toBeInTheDocument();
  });

  it("pages the waiting list by 20 with Show 20 more", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    goOffline();
    for (let i = 0; i < 25; i += 1) await seed(h, `c${String(i).padStart(2, "0")}`);
    await act(async () => h.latest.data.openSheet());
    await act(async () => {
      await h.latest.data.enqueue(obs("zz")); // makes the provider re-read the list
    });
    const sheet = await screen.findByRole("dialog", { name: "On this phone" });
    expect(within(sheet).getAllByTestId("sync-row")).toHaveLength(20);
    const more = within(sheet).getByRole("button", { name: "Show 20 more" });
    userEvent.click(more);
    await waitFor(() => expect(within(sheet).getAllByTestId("sync-row")).toHaveLength(26));
    expect(within(sheet).queryByRole("button", { name: "Show 20 more" })).not.toBeInTheDocument();
    expect(h.live()).toHaveTextContent("6 more shown");
  });

  it("needs sign-in: shows the banner and a Sign in button in the footer", async () => {
    const h = makeHarness();
    await seed(h, "c1");
    h.show({ userId: A, expired: true });
    await ready(h);
    const sheet = await openSheet(h);
    expect(within(sheet).getByText("Sign in to send your 1 waiting item.")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Sign in" })).toBeEnabled();
    expect(within(sheet).queryByRole("button", { name: "Send now" })).not.toBeInTheDocument();
  });

  it("items saved by a newer version are kept and explained; unreadable ones are counted", async () => {
    const h = makeHarness();
    putRawQueueRecord(h.backend, A, { id: "future", userId: A, v: 99, kind: "observation", status: "pending", seq: 1 });
    putRawQueueRecord(h.backend, A, { id: "bad", userId: A });
    h.show();
    await ready(h);
    const sheet = await openSheet(h);
    expect(within(sheet).getByText("1 item was saved by a newer version of Seeds-Bank. Reload to update, then they will send.")).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(within(sheet).getByText("Some items on this phone could not be read.")).toBeInTheDocument();
    expect(within(sheet).getByText("They are kept untouched. Update the app, then open this again.")).toBeInTheDocument();
    expect(h.backend.dbs.get(A).queue.has("future")).toBe(true);
    expect(h.backend.dbs.get(A).queue.has("bad")).toBe(true);
  });

  it("closes with Escape and the Close button, and the chip opens it", async () => {
    const h = makeHarness();
    h.show();
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1"));
    userEvent.click(await screen.findByTestId("sync-chip"));
    const sheet = await screen.findByRole("dialog", { name: "On this phone" });
    userEvent.click(within(sheet).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    userEvent.click(screen.getByTestId("sync-chip"));
    await screen.findByRole("dialog", { name: "On this phone" });
    userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("goes online and sends: the chip counts up, the sheet ends on All sent with each once", async () => {
    const h = makeHarness();
    h.show(undefined, { sentMs: 3000 });
    await ready(h);
    goOffline();
    await h.enqueue(obs("c1"));
    await h.enqueue(obs("c2"));
    const sheet = await openSheet(h);
    goOnline();
    await waitFor(() => expect(within(sheet).getByText("All sent. 2 items, each once.")).toBeInTheDocument());
  });

  describe("Sign in", () => {
    it("takes the person to the sign-in page and remembers where they were", async () => {
      const h = makeHarness();
      await seed(h, "c1");
      h.show({ userId: A, expired: true }, { route: "/app/projects/p1/lines" });
      await ready(h);
      const sheet = await openSheet(h);
      userEvent.click(within(sheet).getByRole("button", { name: "Sign in" }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/signin"));
      expect(screen.getByTestId("where")).toHaveAttribute("data-from", "/app/projects/p1/lines");
    });

    it("from inside a Score session it asks first; Stay stays, Leave and sign in goes", async () => {
      const h = makeHarness();
      await seed(h, "c1");
      h.show({ userId: A, expired: true }, { route: "/app/projects/p1/score" });
      await ready(h);
      const sheet = await openSheet(h);
      userEvent.click(within(sheet).getByRole("button", { name: "Sign in" }));
      const ask = await screen.findByRole("alertdialog");
      expect(ask).toHaveTextContent("Sign in leaves this session. Your saved values stay on this phone. Start the session again to continue.");
      await waitFor(() => expect(within(ask).getByRole("button", { name: "Stay" })).toHaveFocus());
      userEvent.click(within(ask).getByRole("button", { name: "Stay" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
      expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/p1/score");
      userEvent.click(within(sheet).getByRole("button", { name: "Sign in" }));
      userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Leave and sign in" }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/signin"));
    });

    it("the page banner is hidden inside a Score session (the chip is there instead)", async () => {
      const h = makeHarness();
      await seed(h, "c1");
      h.show({ userId: A, expired: true }, { route: "/app/projects/p1/score" });
      await ready(h);
      expect(screen.queryByTestId("sign-in-banner")).not.toBeInTheDocument();
      expect(screen.getByTestId("sync-chip")).toHaveAttribute("data-kind", "signin");
    });
  });

  describe("attention list and focus", () => {
    const attn = { status: "attention", lastError: { code: "invalid_input", message: "m" } };

    it("after Retry or Discard focus goes to the next row's Retry, then to the sheet title when the list is empty", async () => {
      const h = makeHarness();
      await seed(h, "c1", { plantTag: "A-1" }, attn);
      await seed(h, "c2", { plantTag: "B-2" }, attn);
      h.show(undefined, { settleMs: 0 });
      await ready(h);
      goOffline();
      const sheet = await openSheet(h);
      userEvent.click(within(sheet).getByRole("button", { name: "Discard Height 4 for A-1" }));
      userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard" }));
      await waitFor(() => expect(h.latest.data.summary.attention).toBe(1));
      await waitFor(() => expect(within(sheet).getByRole("button", { name: "Retry Height 4 for B-2" })).toHaveFocus());
      userEvent.click(within(sheet).getByRole("button", { name: "Retry Height 4 for B-2" }));
      await waitFor(() => expect(within(sheet).getByRole("heading", { name: "On this phone" })).toHaveFocus());
    });

    it("pages the attention list by 20 too", async () => {
      const h = makeHarness();
      for (let i = 0; i < 22; i += 1) await seed(h, `a${String(i).padStart(2, "0")}`, {}, attn);
      h.show();
      await ready(h);
      const sheet = await openSheet(h);
      expect(within(sheet).getAllByTestId("sync-row")).toHaveLength(20);
      userEvent.click(within(sheet).getByRole("button", { name: "Show 20 more" }));
      await waitFor(() => expect(within(sheet).getAllByTestId("sync-row")).toHaveLength(22));
    });
  });
});
