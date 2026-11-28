import { useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import UserMenu from "./UserMenu";

function Harness() {
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <button onClick={(e) => setAnchor(e.currentTarget)}>open menu</button>
      <UserMenu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} />
    </>
  );
}

const open = (activeUser, onLogout = jest.fn()) => {
  renderWithProviders(<Harness />, { authValue: buildAuthValue({ activeUser, onLogout }) });
  userEvent.click(screen.getByText("open menu"));
  return onLogout;
};

describe("UserMenu", () => {
  beforeEach(() => localStorage.clear());

  it("lists Account, Home site, dark mode and Sign out for a normal user", () => {
    open({ userId: "u1", token: "t" });
    expect(screen.getByRole("menuitem", { name: "Account" })).toHaveAttribute("href", "/app/account");
    expect(screen.getByRole("menuitem", { name: "Home site" })).toHaveAttribute("href", "/welcome");
    expect(screen.getByRole("menuitemcheckbox", { name: "Dark mode" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("adds Admin for admins only", () => {
    open({ userId: "u1", token: "t", isAdmin: true });
    expect(screen.getByRole("menuitem", { name: "Admin" })).toHaveAttribute("href", "/app/admin");
  });

  it("toggles the colour mode", () => {
    open({ userId: "u1", token: "t" });
    userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Dark mode" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Dark mode" })).toHaveAttribute("aria-checked", "true");
    expect(localStorage.getItem("sb-color-mode")).toBe("dark");
  });

  it("signs out", () => {
    const onLogout = open({ userId: "u1", token: "t" });
    userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
