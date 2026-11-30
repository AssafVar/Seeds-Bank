import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { changePassword } from "../../services/serverCalls";
import AccountPassword from "./AccountPassword.jsx";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["changePassword"]));

const fill = (current, next, confirm) => {
  if (current) userEvent.type(screen.getByLabelText("Current password"), current);
  if (next) userEvent.type(screen.getByLabelText("New password"), next);
  if (confirm) userEvent.type(screen.getByLabelText("Confirm new password"), confirm);
  userEvent.click(screen.getByRole("button", { name: "Change password" }));
};

const setup = () => {
  const authValue = buildAuthValue({ activeUser: { userId: "u1", token: "old" } });
  renderWithProviders(<AccountPassword />, { authValue });
  return authValue;
};

describe("AccountPassword", () => {
  afterEach(() => jest.clearAllMocks());

  it.each([
    ["a missing current password", ["", "newpassword1", "newpassword1"], "Enter your current password."],
    ["a short new password", ["oldpassword", "short", "short"], "Use at least 8 characters."],
    ["a new password the same as the current one", ["samepassword", "samepassword", "samepassword"], "Choose a password you are not using now."],
    ["a mismatched confirmation", ["oldpassword", "newpassword1", "newpassword2"], "The passwords don't match."],
  ])("rejects %s without calling the server", (_name, [c, n, f], message) => {
    setup();

    fill(c, n, f);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("rejects a new password over 72 characters", () => {
    setup();
    fill("oldpassword", "a".repeat(73), "a".repeat(73));
    expect(screen.getByText("Use at most 72 characters.")).toBeInTheDocument();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("changes the password, replaces the session with the fresh token and clears the fields", async () => {
    changePassword.mockResolvedValue({ token: "fresh", userId: "u1", email: "c@x.com", isAdmin: false });
    const authValue = setup();

    fill("oldpassword", "newpassword1", "newpassword1");

    expect(await screen.findByText("Password changed.")).toBeInTheDocument();
    expect(changePassword).toHaveBeenCalledWith("oldpassword", "newpassword1");
    expect(authValue.updateActiveUser).toHaveBeenCalledWith({ token: "fresh", userId: "u1", email: "c@x.com", isAdmin: false });
    expect(screen.getByLabelText("Current password")).toHaveValue("");
    expect(screen.getByLabelText("New password")).toHaveValue("");
    expect(screen.getByLabelText("Confirm new password")).toHaveValue("");
  });

  it("shows the server's wrong-password message and keeps the session untouched", async () => {
    changePassword.mockRejectedValue({ response: { status: 400, data: { message: "Your current password is incorrect." } } });
    const authValue = setup();

    fill("wrongpass", "newpassword1", "newpassword1");

    expect(await screen.findByText("Your current password is incorrect.")).toBeInTheDocument();
    expect(authValue.updateActiveUser).not.toHaveBeenCalled();
    expect(screen.queryByText("Password changed.")).not.toBeInTheDocument();
  });
});
