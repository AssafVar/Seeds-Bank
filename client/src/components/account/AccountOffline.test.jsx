import React from "react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { goOffline, resetConnectivity } from "../../test-utils/connectivityControl";
import { A, B, makeHarness, obs, seedBundle } from "../offline/offlineDataHarness";
import AccountPage from "../../pages/account/AccountPage";
import AccountOffline from "./AccountOffline";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "updateProfile", "changePassword", "deleteAccount"]));

beforeEach(() => {
  const calls = require("../../services/serverCalls");
  calls.syncObservations.mockImplementation(() => new Promise(() => {})); // nothing is ever sent in these tests
});
afterEach(() => resetConnectivity());

const section = () => screen.getByRole("region", { name: "Offline on this phone" });

describe("Account: Offline on this phone", () => {
  it("empty: says nothing is saved and offers no remove button", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: <AccountOffline /> });
    expect(await screen.findByText("No populations are available offline.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove all from this phone" })).not.toBeInTheDocument();
    expect(screen.queryByText(/waiting to send and will stay/)).not.toBeInTheDocument();
  });

  it("counts the saved populations and the waiting items, and removes all after a confirm that keeps waiting items", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7 });
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn" });
    await seedBundle(h.backend, B, { populationId: 7 });
    h.show({ userId: A, token: "t" }, { extra: <AccountOffline /> });
    expect(await screen.findByText("2 populations are available offline.")).toBeInTheDocument();
    await h.enqueue(obs("o1"));
    await h.enqueue(obs("o2"));
    // while the sender cannot answer, both wait
    expect(await screen.findByText("2 items are waiting to send and will stay.")).toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Remove all from this phone" }));
    const dialog = screen.getByRole("alertdialog", { name: "Remove 2 populations from this phone?" });
    expect(within(dialog).getByText(/Values and photos waiting to send stay on this phone and will still be sent/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Keep" })).toHaveFocus();
    userEvent.click(within(dialog).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByText("2 populations are available offline.")).toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Remove all from this phone" }));
    userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(h.live()).toHaveTextContent("2 populations were removed from this phone."));
    expect(await screen.findByText("No populations are available offline.")).toBeInTheDocument();
    // waiting items stayed, the other account's copy stayed
    expect(screen.getByText("2 items are waiting to send and will stay.")).toBeInTheDocument();
    const mine = await h.openStore(A);
    expect((await mine.getItems()).items.map((i) => i.id).sort()).toEqual(["o1", "o2"]);
    expect(await mine.listBundles()).toEqual([]);
    expect(await (await h.openStore(B)).listBundles()).toHaveLength(1);
  });

  it("works without signal (it only touches the phone) and makes no server call", async () => {
    const calls = require("../../services/serverCalls");
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, token: "t" }, { extra: <AccountOffline /> });
    expect(await screen.findByText("1 population is available offline.")).toBeInTheDocument();
    await act(async () => goOffline());
    userEvent.click(screen.getByRole("button", { name: "Remove all from this phone" }));
    const one = screen.getByRole("alertdialog", { name: "Remove 1 population from this phone?" });
    expect(within(one).getByText(/^It will no longer work without signal\./)).toBeInTheDocument();
    expect(within(one).getByText(/make it available offline again/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("No populations are available offline.")).toBeInTheDocument();
    expect(calls.syncObservations).not.toHaveBeenCalled();
  });

  it("the Account page lists the section (and its jump chip) only when the phone can keep offline data", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A);
    h.show({ userId: A, token: "t" }, { extra: <AccountPage /> });
    await waitFor(() => expect(screen.getByRole("link", { name: "Offline" })).toBeInTheDocument());
    expect(within(section()).getByRole("heading", { level: 2, name: "Offline on this phone" })).toBeInTheDocument();
    expect(await within(section()).findByText("1 population is available offline.")).toBeInTheDocument();
  });

  it("the Account page leaves it out when storage cannot be opened", async () => {
    const h = makeHarness({ openStoreFor: () => async () => { throw new Error("blocked"); } });
    h.show({ userId: A, token: "t" }, { extra: <AccountPage /> });
    await h.settle(50);
    expect(screen.queryByRole("link", { name: "Offline" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Offline on this phone" })).not.toBeInTheDocument();
  });

  it("when a delete fails it says so calmly, keeps what was not removed, and can be tried again", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7 });
    h.show({ userId: A, token: "t" }, { extra: <AccountOffline /> });
    await screen.findByText("1 population is available offline.");
    const manager = h.latest.data.bundleManager;
    const original = manager.removeAll;
    manager.removeAll = jest.fn().mockRejectedValueOnce(new Error("boom"));
    userEvent.click(screen.getByRole("button", { name: "Remove all from this phone" }));
    userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("Could not remove. Try again.")).toBeInTheDocument();
    expect(screen.getByText("1 population is available offline.")).toBeInTheDocument();
    manager.removeAll = original;
    userEvent.click(screen.getByRole("button", { name: "Remove all from this phone" }));
    userEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByText("No populations are available offline.")).toBeInTheDocument();
    expect(screen.queryByText("Could not remove. Try again.")).not.toBeInTheDocument();
  });
});
