import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { A, makeHarness, obs, seedBundle } from "./offlineDataHarness";
import FreeSpaceDialog from "./FreeSpaceDialog";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["syncObservations", "getOfflineBundle"]));

describe("FreeSpaceDialog: prepared projects", () => {
  beforeEach(() => {
    require("../../services/serverCalls").syncObservations.mockImplementation(() => new Promise(() => {}));
  });

  it("lists prepared populations with a Remove button each, removes only bundles, and never touches waiting items", async () => {
    const h = makeHarness();
    await seedBundle(h.backend, A, { populationId: 7, name: "Spring F3" });
    await seedBundle(h.backend, A, { populationId: 8, name: "Autumn F2" });
    h.show({ userId: A, token: "t" }, { extra: <FreeSpaceDialog open onClose={() => {}} /> });
    await h.settle(30);
    for (let i = 0; i < 5; i += 1) await h.enqueue(obs(`c${i}`, { plantId: "a" }));
    const dialog = await screen.findByRole("dialog", { name: "Free up space" });
    expect(await within(dialog).findByRole("heading", { name: "Populations saved on this phone" })).toBeInTheDocument();
    expect(within(dialog).getByText(/Values and photos waiting to send are not touched/)).toBeInTheDocument();
    const list = within(dialog).getByRole("list", { name: "Populations saved on this phone" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    const store = await h.openStore(A);
    const before = (await store.getItems()).items.map((i) => i.id).sort();
    expect(before).toHaveLength(5);
    userEvent.click(within(list).getByRole("button", { name: "Remove Spring F3 from this phone" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove Spring F3 from this phone?" });
    expect(within(confirm).getByRole("button", { name: "Keep" })).toHaveFocus();
    userEvent.click(within(confirm).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    userEvent.click(within(list).getByRole("button", { name: "Remove Spring F3 from this phone" }));
    userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(1));
    await waitFor(() => expect(h.live()).toHaveTextContent("Spring F3 was removed from this phone."));
    expect(screen.getByRole("heading", { name: "Populations saved on this phone" })).toHaveFocus();
    userEvent.click(within(list).getByRole("button", { name: "Remove Autumn F2 from this phone" }));
    userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Populations saved on this phone" })).not.toBeInTheDocument());
    expect(await store.listBundles()).toEqual([]);
    expect((await store.getItems()).items.map((i) => i.id).sort()).toEqual(before);
  });

  it("shows no prepared-projects section when nothing is prepared", async () => {
    const h = makeHarness();
    h.show({ userId: A, token: "t" }, { extra: <FreeSpaceDialog open onClose={() => {}} /> });
    await h.settle(30);
    const dialog = await screen.findByRole("dialog", { name: "Free up space" });
    expect(within(dialog).queryByText("Populations saved on this phone")).not.toBeInTheDocument();
  });
});
