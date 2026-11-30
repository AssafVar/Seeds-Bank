import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { deleteAccount } from "../../services/serverCalls";
import AccountDelete from "./AccountDelete.jsx";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["deleteAccount"]));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

const setup = () => {
  const authValue = buildAuthValue({ activeUser: { userId: "u1", email: "Casey@Example.com", token: "t" } });
  renderWithProviders(
    <>
      <AccountDelete />
      <Where />
    </>,
    { authValue, route: "/app/account" }
  );
  return authValue;
};

const openDialog = () => {
  userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
  return screen.getByRole("dialog");
};

const fill = (dialog, email, password) => {
  if (email) userEvent.type(within(dialog).getByLabelText("Type your email to confirm"), email);
  if (password) userEvent.type(within(dialog).getByLabelText("Password"), password);
};

const confirmButton = (dialog) => within(dialog).getByRole("button", { name: "Delete account" });

describe("AccountDelete", () => {
  afterEach(() => jest.clearAllMocks());

  it("does not show the dialog until asked", () => {
    setup();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps Delete disabled until the email matches (any case) and a password is typed", () => {
    setup();
    const dialog = openDialog();
    expect(confirmButton(dialog)).toBeDisabled();

    fill(dialog, "casey@example.com", null);
    expect(confirmButton(dialog)).toBeDisabled();

    fill(dialog, null, "secret-pass");
    expect(confirmButton(dialog)).toBeEnabled();
  });

  it("stays disabled for a different email", () => {
    setup();
    const dialog = openDialog();

    fill(dialog, "other@example.com", "secret-pass");

    expect(confirmButton(dialog)).toBeDisabled();
  });

  it("deletes with the password and signs out to the landing page on success", async () => {
    deleteAccount.mockResolvedValue(undefined);
    const authValue = setup();
    const dialog = openDialog();
    fill(dialog, "casey@example.com", "secret-pass");

    userEvent.click(confirmButton(dialog));

    await waitFor(() => expect(authValue.onLogout).toHaveBeenCalledTimes(1));
    expect(deleteAccount).toHaveBeenCalledWith("secret-pass");
    expect(screen.getByTestId("where")).toHaveTextContent("/");
  });

  it("shows the message and a Projects link for owns-projects, and stays signed in", async () => {
    deleteAccount.mockRejectedValue({
      response: { status: 409, data: { message: "You own 3 projects. Delete them first, or ask an admin.", code: "owns-projects", projectCount: 3 } },
    });
    const authValue = setup();
    const dialog = openDialog();
    fill(dialog, "casey@example.com", "secret-pass");

    userEvent.click(confirmButton(dialog));

    expect(await within(dialog).findByText(/You own 3 projects/)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Go to Projects" })).toHaveAttribute("href", "/app/projects");
    expect(authValue.onLogout).not.toHaveBeenCalled();
  });

  it("shows the message for last-admin without a Projects link", async () => {
    deleteAccount.mockRejectedValue({
      response: { status: 409, data: { message: "You are the only admin. Make another admin first.", code: "last-admin" } },
    });
    const authValue = setup();
    const dialog = openDialog();
    fill(dialog, "casey@example.com", "secret-pass");

    userEvent.click(confirmButton(dialog));

    expect(await within(dialog).findByText("You are the only admin. Make another admin first.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("link")).not.toBeInTheDocument();
    expect(authValue.onLogout).not.toHaveBeenCalled();
  });

  it("shows a wrong-password 400 and lets the user retry", async () => {
    deleteAccount.mockRejectedValue({ response: { status: 400, data: { message: "Password is incorrect." } } });
    const authValue = setup();
    const dialog = openDialog();
    fill(dialog, "casey@example.com", "wrong");

    userEvent.click(confirmButton(dialog));

    expect(await within(dialog).findByText("Password is incorrect.")).toBeInTheDocument();
    expect(authValue.onLogout).not.toHaveBeenCalled();
    expect(confirmButton(dialog)).toBeEnabled();
  });

  it("clears what was typed when the dialog is cancelled", async () => {
    setup();
    let dialog = openDialog();
    fill(dialog, "casey@example.com", "secret-pass");

    userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    dialog = openDialog();

    expect(within(dialog).getByLabelText("Password")).toHaveValue("");
    expect(deleteAccount).not.toHaveBeenCalled();
  });
});
