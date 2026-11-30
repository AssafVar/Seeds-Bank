import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { updateProfile } from "../../services/serverCalls";
import AccountDetails from "./AccountDetails.jsx";

jest.mock("../../services/serverCalls", () => require("../../test-utils/serverCallsMock").mockServerCalls(["updateProfile"]));

const setup = (overrides = {}) => {
  const authValue = buildAuthValue({ activeUser: { userId: "u1", userName: "Casey", email: "casey@example.com" }, ...overrides });
  renderWithProviders(<AccountDetails />, { authValue });
  return authValue;
};

describe("AccountDetails", () => {
  afterEach(() => jest.clearAllMocks());

  it("shows the name and a read-only email", () => {
    setup();

    expect(screen.getByLabelText("Name")).toHaveValue("Casey");
    expect(screen.getByLabelText("Email")).toHaveValue("casey@example.com");
    expect(screen.getByLabelText("Email")).toHaveAttribute("readonly");
  });

  it("keeps Save disabled until the name changes", () => {
    setup();
    expect(screen.getByRole("button", { name: "Save name" })).toBeDisabled();

    userEvent.type(screen.getByLabelText("Name"), "!");

    expect(screen.getByRole("button", { name: "Save name" })).toBeEnabled();
  });

  it("saves the trimmed name and updates the session", async () => {
    updateProfile.mockResolvedValue({ userName: "Sam" });
    const authValue = setup();

    userEvent.clear(screen.getByLabelText("Name"));
    userEvent.type(screen.getByLabelText("Name"), "  Sam  ");
    userEvent.click(screen.getByRole("button", { name: "Save name" }));

    expect(await screen.findByText("Saved")).toBeInTheDocument();
    expect(updateProfile).toHaveBeenCalledWith("Sam");
    expect(authValue.updateActiveUser).toHaveBeenCalledWith({ userName: "Sam" });
  });

  it("shows the server message when saving fails and keeps the typed name", async () => {
    updateProfile.mockRejectedValue({ response: { data: { message: "Name is too long." } } });
    const authValue = setup();

    userEvent.type(screen.getByLabelText("Name"), "x");
    userEvent.click(screen.getByRole("button", { name: "Save name" }));

    expect(await screen.findByText("Name is too long.")).toBeInTheDocument();
    expect(authValue.updateActiveUser).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue("Caseyx"));
  });
});
