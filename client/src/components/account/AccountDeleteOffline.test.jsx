import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { resetIndexedDb } from "../../test-utils/idb";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { deleteAccount } from "../../services/serverCalls";
import { openForUser } from "../../libs/offlineStore";
import useOfflineData from "../../hooks/useOfflineData";
import OfflineDataProvider from "../offline/OfflineDataProvider.jsx";
import OfflineUiProvider from "../offline/OfflineUiProvider.jsx";
import AccountDelete from "./AccountDelete.jsx";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["deleteAccount", "syncObservations"]));

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";

function Ready() {
  const { ready } = useOfflineData();
  return <div data-testid="ready">{String(ready)}</div>;
}

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

const seed = async (userId, ids) => {
  const store = await openForUser(userId);
  for (const id of ids) {
    await store.addItem({ id, kind: "observation", projectId: "p", plantId: "pl", payload: { traitId: 1, value: 1 }, createdAt: "2026-12-17T08:00:00.000Z", plantTag: "A-1", traitName: "H", valueText: "1" });
  }
  await store.putBundle({ projectId: "p", populationId: "g", serverTime: "t", data: { plants: [] } });
  store.close();
};
const contents = async (userId) => {
  const store = await openForUser(userId);
  const out = { ids: (await store.getItems()).items.map((i) => i.id), bundles: (await store.listBundles()).length };
  store.close();
  return out;
};

const setup = () => {
  const authValue = buildAuthValue({ activeUser: { userId: A, email: "casey@example.com", token: "t" } });
  renderWithProviders(
    <OfflineUiProvider>
      <OfflineDataProvider>
        <AccountDelete />
        <Where />
        <Ready />
      </OfflineDataProvider>
    </OfflineUiProvider>,
    { authValue, route: "/app/account" }
  );
  return authValue;
};

const openAndConfirm = async () => {
  userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
  const dialog = screen.getByRole("dialog");
  userEvent.type(within(dialog).getByLabelText("Type your email to confirm"), "casey@example.com");
  userEvent.type(within(dialog).getByLabelText("Password"), "pw-pw-pw");
  return dialog;
};

describe("deleting the account and the phone's own offline data", () => {
  beforeEach(() => {
    resetIndexedDb();
    deleteAccount.mockReset();
  });

  it("warns with the number of unsent items, then (after the server confirms) removes only this user's database and signs out without asking", async () => {
    await seed(A, ["a1", "a2"]);
    await seed(B, ["b1"]);
    const authValue = setup();
    await waitFor(() => expect(screen.getByTestId("ready")).toHaveTextContent("true"));
    const dialog = await openAndConfirm();
    expect(dialog).toHaveTextContent("2 items saved on this phone and not sent will be lost.");
    deleteAccount.mockResolvedValue();
    userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete account" }));
    await waitFor(() => expect(authValue.onLogout).toHaveBeenCalled());
    expect(deleteAccount).toHaveBeenCalledWith("pw-pw-pw");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(); // no sign-out warning for a deleted account
    expect(screen.getByTestId("where")).toHaveTextContent("/");
    expect(await contents(A)).toEqual({ ids: [], bundles: 0 });
    expect(await contents(B)).toEqual({ ids: ["b1"], bundles: 1 });
  });

  it("keeps everything when the server refuses the delete", async () => {
    await seed(A, ["a1"]);
    setup();
    await waitFor(() => expect(screen.getByTestId("ready")).toHaveTextContent("true"));
    await openAndConfirm();
    expect(screen.getByRole("dialog")).toHaveTextContent("1 item saved on this phone and not sent will be lost.");
    deleteAccount.mockRejectedValue({ response: { status: 409, data: { message: "You own projects.", code: "owns-projects" } } });
    userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete account" }));
    await screen.findByText("You own projects.");
    expect(await contents(A)).toEqual({ ids: ["a1"], bundles: 1 });
  });

  it("with nothing on the phone there is no warning", async () => {
    setup();
    await waitFor(() => expect(screen.getByTestId("ready")).toHaveTextContent("true"));
    userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole("dialog")).not.toHaveTextContent("will be lost");
  });
});
