import React from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { MIN_FREE_BYTES } from "../../libs/offlineBundles";
import * as api from "../../services/serverCalls";
import { A, B, ageBundle, makeHarness, obs, seedBundle } from "./offlineDataHarness";
import UseOfflineSection, { RemovedNotices } from "./UseOfflineSection";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "getOfflineBundle"]));

const line = { id: 1, name: "Roma", populations: [{ id: 7, name: "Spring F3", label: "F3", plantCount: 2 }] };
const section = (lines = [line]) => (
  <>
    <RemovedNotices projectId="p1" />
    <UseOfflineSection projectId="p1" projectName="Heirloom" lines={lines} traitCount={1} />
  </>
);
const page = (n = 2, over = {}) => ({
  serverTime: "2026-12-20T10:00:00Z",
  projectId: "p1",
  population: { id: 7, label: "F3", name: "Spring F3" },
  traits: [{ id: 1, name: "Height", type: "number", displayOrder: 1, options: [] }],
  plants: { items: Array.from({ length: n }, (_, i) => ({ plantId: `x${i}`, tag: `T-${i}`, traits: [] })), totalCount: n, page: 1, pageSize: 500, totalPages: 1 },
  ...over,
});
const card = () => screen.getByRole("listitem", { name: "Spring F3" });
const setStorage = (estimate) => Object.defineProperty(navigator, "storage", { value: estimate ? { estimate } : undefined, configurable: true });

beforeEach(() => {
  api.getOfflineBundle.mockReset();
  api.getOfflineBundle.mockImplementation(async () => page());
  api.syncObservations.mockImplementation(() => new Promise(() => {}));
});
afterEach(() => {
  resetConnectivity();
  setStorage(undefined);
});

describe("Use offline cards", () => {
  it("not on this phone: says so, explains the section, and prepares with progress, then Ready offline", async () => {
    let release;
    api.getOfflineBundle.mockImplementation(() => new Promise((r) => { release = () => r(page()); }));
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section() });
    expect(await screen.findByRole("heading", { level: 2, name: "Use offline" })).toBeInTheDocument();
    expect(screen.getByText(/Make a population available offline before you go out/)).toBeInTheDocument();
    expect(screen.getByText("Photos you looked at earlier are not saved for offline. Photos you take offline show from this phone until they are sent.")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Populations" })).toBeInTheDocument();
    expect(within(card()).getByRole("heading", { level: 3, name: "Spring F3" })).toBeInTheDocument();
    expect(within(card()).getByText("2 plants, 1 trait")).toBeInTheDocument();
    expect(within(card()).getByText("Not available offline")).toBeInTheDocument();
    userEvent.click(within(card()).getByRole("button", { name: "Make available offline" }));
    expect(await screen.findByText("Preparing Spring F3...")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Preparing progress" })).toBeInTheDocument();
    expect(screen.getByText("0 of 2 plants")).toBeInTheDocument();
    expect(screen.getByText("Keep the app open until this finishes.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(h.live()).toHaveTextContent("Preparing Spring F3.");
    await act(async () => release());
    expect(await within(card()).findByText("Ready offline")).toBeInTheDocument();
    expect(within(card()).getByText(/^Saved \d\d:\d\d$/)).toBeInTheDocument();
    expect(within(card()).getByText("Removed from this phone after 30 days unused.")).toBeInTheDocument();
    expect(within(card()).getByRole("button", { name: "Update" })).toBeInTheDocument();
    expect(h.live()).toHaveTextContent("Spring F3 is ready offline.");
    expect(within(card()).getByRole("heading", { level: 3 })).toHaveFocus();
    expect(api.getOfflineBundle).toHaveBeenCalledWith(A, "p1", 7, { page: 1 });
    const saved = await (await h.openStore(A)).getBundle("p1", 7);
    expect(saved.summary).toMatchObject({ populationName: "Spring F3", lineName: "Roma", projectName: "Heirloom", plantCount: 2 });
  });

  it("Cancel returns to Not available offline and saves nothing", async () => {
    let release;
    api.getOfflineBundle.mockImplementation(() => new Promise((r) => { release = () => r(page(2, { plants: { items: [{ plantId: "x", tag: "T" }], totalCount: 1000, page: 1, pageSize: 500, totalPages: 2 } })); }));
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section() });
    userEvent.click(await screen.findByRole("button", { name: "Make available offline" }));
    userEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await act(async () => release());
    await waitFor(() => expect(within(card()).getByText("Not available offline")).toBeInTheDocument());
    expect(await (await h.openStore(A)).listBundles()).toEqual([]);
  });

  it("with no signal: the button is aria-disabled with a Needs signal caption, and a tap prepares nothing", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section() });
    await screen.findByRole("button", { name: "Make available offline" });
    goOffline();
    const button = screen.getByRole("button", { name: "Make available offline" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(within(card()).getByText("Needs signal")).toBeInTheDocument();
    userEvent.click(button);
    expect(await screen.findByText("Needs signal. Nothing was prepared.")).toBeInTheDocument();
    expect(api.getOfflineBundle).not.toHaveBeenCalled();
  });

  it("a server failure says nothing was saved and offers Try again", async () => {
    api.getOfflineBundle.mockRejectedValueOnce({ response: { status: 500 } });
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section() });
    userEvent.click(await screen.findByRole("button", { name: "Make available offline" }));
    expect(await screen.findByText("Could not prepare Spring F3. Nothing was saved on this phone.")).toBeInTheDocument();
    await waitFor(() => expect(h.live()).toHaveTextContent("Could not prepare Spring F3."));
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await within(card()).findByText("Ready offline")).toBeInTheDocument();
  });

  it("no access (403) says so", async () => {
    api.getOfflineBundle.mockRejectedValue({ response: { status: 403 } });
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section() });
    userEvent.click(await screen.findByRole("button", { name: "Make available offline" }));
    expect(await screen.findByText("You do not have access to this project.")).toBeInTheDocument();
  });

  it("under 50 MB free it does not even ask the server and shows the not-enough-space alert", async () => {
    setStorage(async () => ({ usage: 0, quota: MIN_FREE_BYTES - 1 }));
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section() });
    userEvent.click(await screen.findByRole("button", { name: "Make available offline" }));
    expect(await screen.findByText("Not enough space on this phone to use this project offline.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "How to free space" })).toBeInTheDocument();
    expect(api.getOfflineBundle).not.toHaveBeenCalled();
  });

  it("a population with no plants cannot be prepared", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section([{ ...line, populations: [{ id: 7, name: "Spring F3", label: "F3", plantCount: 0 }] }]) });
    const button = await screen.findByRole("button", { name: "Make available offline" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("No plants yet")).toBeInTheDocument();
    userEvent.click(button);
    expect(api.getOfflineBundle).not.toHaveBeenCalled();
  });

  it("expiring and stale copies say so; Update becomes the main button for a stale one", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    ageBundle(h.backend, A, "p1", 7, { savedDays: 9, usedDays: 25 });
    h.show({ userId: A, token: "t" }, { extra: section() });
    expect(await screen.findByText(/^Will be removed from this phone on \d{1,2} \w{3} if not used\.$/)).toBeInTheDocument();
    expect(screen.getByText("This copy is 9 days old. Update it before you go out.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Update" })).toHaveClass("MuiButton-contained");
  });

  it("Remove from phone asks first (focus on Keep), keeps waiting values, and says it was removed", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, token: "t" }, { extra: section() });
    await h.settle(30);
    await h.enqueue(obs("c1", { plantId: "a" }));
    userEvent.click(await screen.findByRole("button", { name: "Remove Spring F3 from phone" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove Spring F3 from this phone?" });
    expect(dialog).toHaveTextContent("Values and photos waiting to send stay on this phone and will still be sent.");
    expect(within(dialog).getByRole("button", { name: "Keep" })).toHaveFocus();
    userEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(card()).getByText("Ready offline")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Remove Spring F3 from phone" }));
    userEvent.click(await within(await screen.findByRole("alertdialog")).findByRole("button", { name: "Remove" }));
    expect(await within(card()).findByText("Not available offline")).toBeInTheDocument();
    await waitFor(() => expect(h.live()).toHaveTextContent("Spring F3 was removed from this phone."));
    expect((await (await h.openStore(A)).getItems()).items.map((i) => i.id)).toContain("c1");
  });

  it("pages many populations 20 at a time", async () => {
    const populations = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, name: `Pop ${i + 1}`, label: `F${i}`, plantCount: 3 }));
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section([{ ...line, populations }]) });
    expect(await screen.findAllByRole("listitem")).toHaveLength(20);
    userEvent.click(screen.getByRole("button", { name: "Show 20 more" }));
    expect(await screen.findAllByRole("listitem")).toHaveLength(25);
    expect(screen.queryByRole("button", { name: "Show 20 more" })).not.toBeInTheDocument();
  });

  it("is not rendered for a project with no populations", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: section([{ ...line, populations: [] }]) });
    await h.settle(30);
    expect(screen.queryByRole("heading", { name: "Use offline" })).not.toBeInTheDocument();
  });

  it("another account's copies never show on this account's cards", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: B, token: "t" }, { extra: section() });
    expect(await within(await screen.findByRole("listitem", { name: "Spring F3" })).findByText("Not available offline")).toBeInTheDocument();
  });

  it("tells once that a copy was removed after 30 days unused, and Got it dismisses it", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    ageBundle(h.backend, A, "p1", 7, { savedDays: 40, usedDays: 40 });
    h.show({ userId: A, token: "t" }, { extra: section() });
    expect(await screen.findByText("Spring F3 was removed from this phone after 30 days unused. Anything waiting to send was not touched. Make it available offline again when you have signal.")).toBeInTheDocument();
    expect(await (await h.openStore(A)).listBundles()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByText(/was removed from this phone after 30 days unused/)).not.toBeInTheDocument());
  });

  it("the 30 day sweep at start leaves an old copy that still has a waiting value and never touches the queue", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    const store = await h.openStore(A);
    const { createOfflineQueue } = require("../../libs/offlineQueue");
    const q = createOfflineQueue({ store, getUserId: () => A });
    await q.enqueue(obs("c9", { plantId: "a" }));
    store.close();
    ageBundle(h.backend, A, "p1", 7, { savedDays: 40, usedDays: 40 });
    h.show({ userId: A, token: "t" }, { extra: section() });
    expect(await within(await screen.findByRole("listitem", { name: "Spring F3" })).findByText("Ready offline")).toBeInTheDocument();
    expect(screen.queryByText(/was removed from this phone after 30 days unused/)).not.toBeInTheDocument();
  });
});
