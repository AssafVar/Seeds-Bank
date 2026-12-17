import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { deleteAccount } from "../../services/serverCalls";
import { OfflineDataContext, defaultOfflineData } from "../offline/offlineDataContext";
import OfflineUiProvider from "../offline/OfflineUiProvider.jsx";
import AccountDelete from "./AccountDelete.jsx";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["deleteAccount"]));

it("tries the local delete twice and tells the person when another tab still holds it, then still signs out", async () => {
  deleteAccount.mockResolvedValue();
  const removeOwnData = jest.fn().mockResolvedValue(false);
  const authValue = buildAuthValue({ activeUser: { userId: "u1", email: "c@e.com", token: "t" } });
  renderWithProviders(
    <OfflineUiProvider>
      <OfflineDataContext.Provider value={{ ...defaultOfflineData, removeOwnData }}>
        <AccountDelete />
      </OfflineDataContext.Provider>
    </OfflineUiProvider>,
    { authValue }
  );
  userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
  const dialog = screen.getByRole("dialog");
  userEvent.type(within(dialog).getByLabelText("Type your email to confirm"), "c@e.com");
  userEvent.type(within(dialog).getByLabelText("Password"), "pw-pw-pw");
  userEvent.click(within(dialog).getByRole("button", { name: "Delete account" }));
  expect(await screen.findByText("Some data on this phone will be removed when other tabs close.")).toBeInTheDocument();
  expect(removeOwnData).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(authValue.onLogout).toHaveBeenCalled());
});
