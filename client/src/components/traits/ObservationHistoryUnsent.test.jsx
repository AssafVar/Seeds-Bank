import React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import { plant, trait } from "../../test-utils/pedigreeFixtures";
import * as api from "../../services/serverCalls";
import { localToday } from "../../libs/observations";
import { A, B, makeHarness } from "../offline/offlineDataHarness";
import PlantTraitsSection from "./PlantTraitsSection";
import ObservationHistory from "./ObservationHistory";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "createObservations", "deleteObservation", "updateObservation", "getObservations"]));

jest.setTimeout(30000);

const weight = trait({ id: 1, name: "Fruit weight", unit: "g" });
const today = localToday();
const serverRow = (over = {}) => ({ id: 5, plantId: "pl-1", traitId: 1, value: 10, observedOn: today, source: "typed", confirmed: true, createdAt: `${today}T08:05:00Z`, clientId: null, ...over });
const unsent = (id, over = {}) => ({
  kind: "observation",
  id,
  projectId: "p1",
  plantId: "pl-1",
  payload: { traitId: 1, value: 12, observedOn: today },
  plantTag: "RA-1",
  traitName: "Fruit weight",
  valueText: "12 g",
  ...over,
});
const history = <ObservationHistory userId={A} projectId="p1" plantId="pl-1" trait={weight} version={0} hidden={false} onEdit={() => {}} onDelete={() => {}} onGone={() => {}} />;
const items = () => within(screen.getByRole("list", { name: /History of Fruit weight/ })).getAllByRole("listitem");

beforeEach(() => {
  api.syncObservations.mockReset();
  api.syncObservations.mockImplementation(() => new Promise(() => {})); // nothing is sent: the value stays on the phone
  api.getObservations.mockReset();
  localStorage.clear();
});
afterEach(resetConnectivity);

describe("plant sheet history with values still on this phone", () => {
  it("shows an unsent value at the top, marked 'On this phone, not yet sent', with no edit or delete", async () => {
    api.getObservations.mockResolvedValue({ items: [serverRow()], page: 1, pageSize: 10, totalCount: 1 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue(unsent("c1", { payload: { traitId: 1, value: 12, observedOn: "2026-01-01" } }));
    await waitFor(() => expect(items()).toHaveLength(2));
    const rows = items();
    expect(rows[1]).toHaveTextContent("12 g");
    expect(rows[1]).toHaveTextContent("On this phone, not yet sent");
    expect(within(rows[1]).queryByRole("button")).not.toBeInTheDocument();
    expect(within(rows[0]).getAllByRole("button")).toHaveLength(2); // the server row keeps Edit and Delete
    expect(within(rows[0]).queryByText("On this phone, not yet sent")).not.toBeInTheDocument();
    goOnline();
  });

  it("shows it even when the history itself cannot be loaded without signal", async () => {
    api.getObservations.mockRejectedValue(new Error("Network Error"));
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue(unsent("c1"));
    expect(await screen.findByText("On this phone, not yet sent")).toBeInTheDocument();
    goOnline();
  });

  it("a history that could not load for want of signal is a neutral note (not red) and loads by itself when signal returns", async () => {
    api.getObservations.mockRejectedValueOnce(Object.assign(new Error("HTTP 500"), { response: { status: 500 } })).mockResolvedValue({ items: [serverRow()], page: 1, pageSize: 10, totalCount: 1 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    expect(await screen.findByText("Needs signal. The history will work again when you are back online.")).toBeInTheDocument();
    expect(screen.queryByText(/Could not (load|refresh) the history/)).not.toBeInTheDocument();
    goOffline();
    goOnline();
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(api.getObservations).toHaveBeenCalledTimes(2);
  });

  it("a real error (not a signal problem) stays red", async () => {
    api.getObservations.mockRejectedValue(Object.assign(new Error("HTTP 400"), { response: { status: 400 } }));
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    expect(await screen.findByText(/Could not load the history/)).toBeInTheDocument();
  });

  it("a phone row and its server twin (same client id) are one row", async () => {
    api.getObservations.mockResolvedValue({ items: [serverRow({ id: 9, value: 12, clientId: "c1" })], page: 1, pageSize: 10, totalCount: 1 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue(unsent("c1"));
    await h.settle(60);
    expect(items()).toHaveLength(1);
    expect(screen.queryByText("On this phone, not yet sent")).not.toBeInTheDocument();
    goOnline();
  });

  it("never lists another plant's, another trait's or another account's values", async () => {
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue(unsent("other-plant", { plantId: "pl-2" }));
    await h.enqueue(unsent("other-trait", { payload: { traitId: 2, value: 1, observedOn: today } }));
    await h.enqueue(unsent("other-project", { projectId: "p2" }));
    await h.settle(60);
    expect(screen.getByText("Nothing recorded for this plant yet.")).toBeInTheDocument();
    goOnline();
  });

  it("another account on the phone sees nothing of the first account's waiting values", async () => {
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue(unsent("c1"));
    await screen.findByText("On this phone, not yet sent");
    h.signInAs({ userId: B, token: "tokB" });
    await h.settle(80);
    expect(screen.queryByText("On this phone, not yet sent")).not.toBeInTheDocument();
    goOnline();
  });

  it("two values for the same day: both rows show their tap times and the later one says In use", async () => {
    api.getObservations.mockResolvedValue({ items: [serverRow({ id: 7, value: 10, createdAt: `${today}T08:05:00Z` })], page: 1, pageSize: 10, totalCount: 1 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await h.enqueue(unsent("c1"));
    await waitFor(() => expect(items()).toHaveLength(2));
    const [first, second] = items();
    expect(within(first).getByText("In use")).toBeInTheDocument();
    expect(within(first).getByText(/^Tapped \d\d:\d\d$/)).toBeInTheDocument();
    expect(within(second).queryByText("In use")).not.toBeInTheDocument();
    expect(within(second).getByText(/^Tapped \d\d:\d\d$/)).toBeInTheDocument();
    goOnline();
  });

  it("a single value shows no In use and no tap time", async () => {
    api.getObservations.mockResolvedValue({ items: [serverRow()], page: 1, pageSize: 10, totalCount: 1 });
    const h = makeHarness();
    h.show({ userId: A, token: "tok" }, { extra: history });
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(screen.queryByText("In use")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Tapped/)).not.toBeInTheDocument();
  });
});

describe("plant sheet trait row: 2 values today", () => {
  it("a second value saved today shows the chip on the trait row, and the first one does not", async () => {
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
    const h = makeHarness();
    const sheet = <PlantTraitsSection userId={A} projectId="p1" plant={plant({ plantId: "pl-1", tag: "RA-1" })} traits={[weight]} onRefresh={jest.fn()} onStale={jest.fn()} showToast={jest.fn()} announce={jest.fn()} />;
    h.show({ userId: A, token: "tok" }, { extra: sheet });
    await waitFor(() => expect(h.latest.data.ready).toBe(true));
    goOffline();
    await act(async () => userEvent.click(screen.getByRole("button", { name: /Fruit weight/ })));
    for (const v of ["12", "14"]) {
      await act(async () => userEvent.click(await screen.findByRole("button", { name: "Add observation" })));
      const form = await screen.findByRole("form", { name: "New Fruit weight observation" });
      await act(async () => {
        userEvent.type(within(form).getByLabelText("Value"), v);
      });
      await act(async () => userEvent.click(within(form).getByRole("button", { name: "Save" })));
      await waitFor(() => expect(screen.queryByRole("form", { name: "New Fruit weight observation" })).not.toBeInTheDocument());
      if (v === "12") expect(screen.queryByText("2 values today")).not.toBeInTheDocument();
    }
    expect(await screen.findByText("2 values today")).toBeInTheDocument();
    goOnline();
  });
});
