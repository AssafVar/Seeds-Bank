import React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { plant, trait } from "../../test-utils/pedigreeFixtures";
import * as api from "../../services/serverCalls";
import { A, makeHarness } from "../offline/offlineDataHarness";
import PlantTraitsSection from "./PlantTraitsSection";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "createObservations", "deleteObservation", "updateObservation", "getObservations"]));

jest.setTimeout(30000);

const weight = trait({ id: 1, name: "Fruit weight", unit: "g" });
const okSync = (_u, _p, items) => Promise.resolve({ results: items.map((i) => ({ clientId: i.clientId, status: "created", observation: { id: 900 } })) });

function section(showToast) {
  return <PlantTraitsSection userId={A} projectId="p1" plant={plant({ plantId: "pl-1", tag: "RA-1" })} traits={[weight]} onRefresh={jest.fn()} onStale={jest.fn()} showToast={showToast} announce={jest.fn()} />;
}

async function saveOne(h, showToast) {
  h.show({ userId: A, token: "tok" }, { extra: section(showToast), settleMs: 0 });
  await waitFor(() => expect(h.latest.data.ready).toBe(true));
  await act(async () => userEvent.click(screen.getByRole("button", { name: /Fruit weight/ })));
  await act(async () => userEvent.click(await screen.findByRole("button", { name: "Add observation" })));
  const form = await screen.findByRole("form", { name: "New Fruit weight observation" });
  await act(async () => {
    userEvent.type(within(form).getByLabelText("Value"), "12");
  });
  await act(async () => userEvent.click(within(form).getByRole("button", { name: "Save" })));
}

describe("plant sheet saves phone first", () => {
  beforeEach(() => {
    api.syncObservations.mockReset();
    api.syncObservations.mockImplementation(okSync);
    api.createObservations.mockReset();
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
    localStorage.clear();
  });
  afterEach(resetConnectivity);

  it("offline: the value is queued and the toast says it is on this phone and will send when back online", async () => {
    const h = makeHarness();
    const showToast = jest.fn();
    h.show({ userId: A, token: "tok" }, { extra: section(showToast), settleMs: 0 });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await act(async () => userEvent.click(screen.getByRole("button", { name: /Fruit weight/ })));
    await act(async () => userEvent.click(await screen.findByRole("button", { name: "Add observation" })));
    const form = await screen.findByRole("form", { name: "New Fruit weight observation" });
    await act(async () => {
      userEvent.type(within(form).getByLabelText("Value"), "12");
    });
    await act(async () => userEvent.click(within(form).getByRole("button", { name: "Save" })));
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(showToast.mock.calls[0][0]).toBe("Saved on this phone. It will send when you are back online.");
    expect(api.createObservations).not.toHaveBeenCalled();
    expect(h.latest.data.counts.pending).toBe(1);
    goOnline();
  });

  it("online: the toast keeps its normal text and the value goes through the queue", async () => {
    const h = makeHarness();
    const showToast = jest.fn();
    await saveOne(h, showToast);
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(showToast.mock.calls[0][0]).toBe("Fruit weight saved for RA-1");
    expect(api.createObservations).not.toHaveBeenCalled();
    await waitFor(() => expect(api.syncObservations).toHaveBeenCalledTimes(1));
  });
});

describe("plant sheet direct save (the phone cannot keep data) when the server turns the sign-in down", () => {
  const { OfflineDataContext, defaultOfflineData } = require("../offline/offlineDataContext");
  const { renderWithProviders } = require("../../test-utils/renderWithProviders");

  it.each([
    [401, "Sign in to save this value. Nothing was changed."],
    [403, /another account/],
  ])("a %s shows the sign-in note, keeps the typed value and asks the app for 'Sign in to send'", async (status, text) => {
    api.createObservations.mockReset();
    api.createObservations.mockRejectedValue({ response: { status, data: "" } });
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
    const signalSignIn = jest.fn();
    renderWithProviders(
      <OfflineDataContext.Provider value={{ ...defaultOfflineData, signalSignIn }}>{section(jest.fn())}</OfflineDataContext.Provider>,
      { authValue: { activeUser: { userId: A, token: "t" } } }
    );
    await act(async () => userEvent.click(screen.getByRole("button", { name: /Fruit weight/ })));
    await act(async () => userEvent.click(await screen.findByRole("button", { name: "Add observation" })));
    const form = await screen.findByRole("form", { name: "New Fruit weight observation" });
    await act(async () => {
      userEvent.type(within(form).getByLabelText("Value"), "12");
    });
    await act(async () => userEvent.click(within(form).getByRole("button", { name: "Save" })));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(signalSignIn).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole("form", { name: "New Fruit weight observation" })).getByLabelText("Value")).toHaveValue("12");
  });
});
