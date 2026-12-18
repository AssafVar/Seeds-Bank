import React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { plant, trait } from "../../test-utils/pedigreeFixtures";
import { openMemoryStoreForUser } from "../../test-utils/memoryOfflineStore";
import * as api from "../../services/serverCalls";
import { A, B, makeHarness } from "../offline/offlineDataHarness";
import { localToday } from "../../libs/observations";
import ScoreSession from "./ScoreSession";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "createObservations", "deleteObservation"]));
jest.mock("../../hooks/useScorePhotos", () => ({
  __esModule: true,
  default: () => ({ enabled: false, unsaved: 0, sending: 0, failed: [], addedCount: 0, notices: {}, countFor: () => 0, dismissNotices: () => {}, retryFailed: () => {}, removeFailed: () => {} }),
}));

jest.setTimeout(30000);

const weight = trait({ id: 1, name: "Fruit weight", unit: "g" });
const plants = [plant({ plantId: "a", tag: "A-014" }), plant({ plantId: "b", tag: "A-015" })];
const session = (props = {}) => (
  <ScoreSession userId={A} projectId="p1" trait={weight} plants={plants} date="2026-12-17" auto={false} capped={false} onExit={() => {}} populationNames={{}} {...props} />
);
const okSync = (_u, _p, items) => Promise.resolve({ results: items.map((i) => ({ clientId: i.clientId, status: "created", observation: { id: 900 } })) });
const itemsOf = async (h, id = A) => (await (await openMemoryStoreForUser(h.backend, id)).getItems()).items;
const live = () => screen.getAllByRole("status").find((el) => !el.hasAttribute("data-testid"));

async function start(h, props) {
  h.show({ userId: A, token: "tok" }, { extra: session(props), settleMs: 0 });
  await waitFor(() => expect(h.latest.data.ready).toBe(true));
  await h.settle(30);
}
const type = async (text) => {
  await act(async () => {
    userEvent.type(screen.getByLabelText("Value for A-014"), text);
  });
};

describe("Score session saves phone first", () => {
  beforeEach(() => {
    api.syncObservations.mockReset();
    api.syncObservations.mockImplementation(okSync);
    api.createObservations.mockReset();
    api.deleteObservation.mockReset();
    localStorage.clear();
  });
  afterEach(resetConnectivity);

  it("online: the tap goes to the queue, the session advances at once, the loop sends, and there is no marker", async () => {
    const h = makeHarness();
    await start(h);
    await type("42{enter}");
    expect(await screen.findByText("Plant 2 of 2")).toBeInTheDocument();
    expect(api.createObservations).not.toHaveBeenCalled();
    await waitFor(() => expect(api.syncObservations).toHaveBeenCalledTimes(1));
    expect(api.syncObservations.mock.calls[0][2][0]).toMatchObject({ plantId: "a", traitId: 1, value: 42, observedOn: "2026-12-17" });
    expect(live()).toHaveTextContent("Saved 42 g for A-014, next A-015");
    expect(screen.queryByText("On this phone")).not.toBeInTheDocument();
    await waitFor(async () => expect(await itemsOf(h)).toEqual([]));
  });

  it("offline: saves, advances, shows the marker and the line, announces 'on this phone', and nothing is sent", async () => {
    const h = makeHarness();
    await start(h);
    goOffline();
    await type("42{enter}");
    await screen.findByText("Plant 2 of 2");
    expect(live()).toHaveTextContent("Saved 42 g for A-014 on this phone, not yet sent, next A-015");
    expect(api.syncObservations).not.toHaveBeenCalled();
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Back" })));
    expect(screen.getByText("On this phone")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Fruit weight 42 g, saved on this phone, not yet sent" })).toBeInTheDocument();
    expect(screen.getByText("Saved on this phone, not yet sent. It will send when you are back online.")).toBeInTheDocument();
    expect((await itemsOf(h)).map((i) => i.valueText)).toEqual(["42 g"]);
  });

  it("the marker goes when the value is sent, and the entry keeps the server id for Remove", async () => {
    const h = makeHarness();
    await start(h);
    goOffline();
    await type("42{enter}");
    await screen.findByText("Plant 2 of 2");
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Back" })));
    goOnline();
    await waitFor(async () => {
      expect(api.syncObservations).toHaveBeenCalledTimes(1);
      expect(await itemsOf(h)).toEqual([]);
    });
    await waitFor(() => expect(screen.queryByText("On this phone")).not.toBeInTheDocument());
    api.deleteObservation.mockResolvedValue();
    // The offline look goes a moment after signal returns (the connectivity debounce).
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove 42 g" })).not.toHaveAttribute("aria-disabled"), { timeout: 8000 });
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Remove 42 g" })));
    await waitFor(() => expect(api.deleteObservation).toHaveBeenCalledWith(A, "p1", "a", 900));
  });

  it("Remove on a waiting value cancels it on the phone, offline, without a dialog or the server", async () => {
    const h = makeHarness();
    await start(h);
    goOffline();
    await type("42{enter}");
    await screen.findByText("Plant 2 of 2");
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Back" })));
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Remove 42 g" })));
    await waitFor(() => expect(screen.queryByText("On this phone")).not.toBeInTheDocument());
    expect(live()).toHaveTextContent("Removed Fruit weight 42 g for A-014. It was not sent.");
    expect(await itemsOf(h)).toEqual([]);
    expect(api.deleteObservation).not.toHaveBeenCalled();
  });

  it("Remove on a value the server has is aria-disabled with no signal and changes nothing", async () => {
    const h = makeHarness();
    await start(h);
    await type("42{enter}");
    await screen.findByText("Plant 2 of 2");
    await waitFor(async () => expect(await itemsOf(h)).toEqual([]));
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Back" })));
    await waitFor(() => expect(screen.getByRole("button", { name: "Remove 42 g" })).toBeInTheDocument());
    goOffline();
    const remove = screen.getByRole("button", { name: "Remove 42 g" });
    expect(remove).toHaveAttribute("aria-disabled", "true");
    await act(async () => userEvent.click(remove));
    expect(api.deleteObservation).not.toHaveBeenCalled();
    expect(within(screen.getByRole("group", { name: "Saved for this plant" })).getByText("42 g")).toBeInTheDocument();
  });

  it("storage full: the plant stays, the typed value stays, the alert shows, nothing is written; Try again saves", async () => {
    const h = makeHarness();
    await start(h);
    h.backend.failNextWrite = true;
    await type("42{enter}");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This phone is full, so this value was not saved.");
    expect(alert).toHaveFocus();
    expect(screen.getByText("Plant 1 of 2")).toBeInTheDocument();
    expect(screen.getByLabelText("Value for A-014")).toHaveValue("42");
    expect(await itemsOf(h)).toEqual([]);
    expect(api.createObservations).not.toHaveBeenCalled();
    await act(async () => userEvent.click(within(alert).getByRole("button", { name: "Try again" })));
    expect(await screen.findByText("Plant 2 of 2")).toBeInTheDocument();
    await waitFor(() => expect(api.syncObservations).toHaveBeenCalledTimes(1));
  });

  it("hostile text in a plant tag and value is shown as text", async () => {
    const evil = '<img src=x onerror="window.__pwn=1">';
    const h = makeHarness();
    await start(h, { plants: [plant({ plantId: "a", tag: evil })] });
    goOffline();
    await act(async () => {
      userEvent.type(screen.getByLabelText(`Value for ${evil}`), "5{enter}");
    });
    await screen.findByText("Session finished");
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(window.__pwn).toBeUndefined();
  });

  it("the leave dialog and the end screen say values are waiting on this phone", async () => {
    const h = makeHarness();
    await start(h);
    goOffline();
    await type("42{enter}");
    await screen.findByText("Plant 2 of 2");
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Close scoring session" })));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/1 value is waiting on this phone\. It stays safe and sends when you have signal\./)).toBeInTheDocument();
    await act(async () => userEvent.click(within(dialog).getByRole("button", { name: "Keep scoring" })));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Skip plant" })));
    await screen.findByText("Session finished");
    expect(screen.getByTestId("session-waiting")).toHaveTextContent("1 value is saved on this phone, not yet sent. It sends when you have signal.");
    expect(screen.queryByText(/Everything is already saved/)).not.toBeInTheDocument();
  });

  it("a second value for the same plant, trait and day shows the clash line", async () => {
    const h = makeHarness();
    await start(h, { date: localToday() });
    goOffline();
    await type("42");
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Add another" })));
    await type("43");
    await act(async () => userEvent.click(screen.getByRole("button", { name: "Add another" })));
    expect(screen.getByTestId("clash-notice")).toHaveTextContent(/^2 values for A-014 today\. Both are kept\. The one tapped last, \d\d:\d\d, is used\.$/);
  });

  it("another account's waiting items are never sent from this session", async () => {
    const h = makeHarness();
    h.show({ userId: B, token: "tok" }, { settleMs: 0 });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue({ kind: "observation", id: "bs1", projectId: "p9", plantId: "x", payload: { traitId: 1, value: 1, observedOn: "2026-12-17" }, plantTag: "B-1", traitName: "Height", valueText: "1" });
    h.signInAs({ userId: A, token: "tok" });
    await waitFor(() => expect(h.latest.data.userId).toBe(A));
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOnline();
    await h.settle(100);
    expect(api.syncObservations).not.toHaveBeenCalled();
    expect(h.latest.data.summary.waiting).toBe(0);
  });

  it("a 400 from the direct fallback is shown as a field error (no provider: storage unavailable)", async () => {
    api.createObservations.mockRejectedValue({ response: { status: 400, data: { message: "Too big", field: "value" } } });
    const { renderWithProviders, buildAuthValue } = require("../../test-utils/renderWithProviders.jsx");
    renderWithProviders(session(), { authValue: buildAuthValue({ activeUser: { userId: A } }) });
    await act(async () => {
      userEvent.type(screen.getByLabelText("Value for A-014"), "500{enter}");
    });
    expect(await screen.findByText("Too big")).toBeInTheDocument();
    expect(screen.getByText("Plant 1 of 2")).toBeInTheDocument();
  });
});
