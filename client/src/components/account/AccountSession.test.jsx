import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import AccountSession from "./AccountSession.jsx";

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

describe("AccountSession", () => {
  it("shows who is signed in and signs out to the landing page", () => {
    const authValue = buildAuthValue({ activeUser: { userId: "u1", email: "casey@example.com" } });
    renderWithProviders(
      <>
        <AccountSession />
        <Where />
      </>,
      { authValue, route: "/app/account" }
    );

    expect(screen.getByText("Signed in as casey@example.com.")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(authValue.onLogout).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("where")).toHaveTextContent("/");
  });
});
