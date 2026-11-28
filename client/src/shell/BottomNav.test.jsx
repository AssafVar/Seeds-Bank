import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import BottomNav from "./BottomNav";

const user = { userId: "u1", token: "t" };
const render = (options = {}) =>
  renderWithProviders(<BottomNav />, { authValue: buildAuthValue({ activeUser: user }), route: "/app", ...options });

describe("BottomNav", () => {
  beforeEach(() => localStorage.clear());

  it("shows Home, Projects, Fields and More", () => {
    render();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(within(nav).getByRole("link", { name: "Home" })).toHaveAttribute("href", "/app");
    expect(within(nav).getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/app/projects");
    expect(within(nav).getByRole("link", { name: "Fields" })).toHaveAttribute("href", "/app/fields");
    expect(within(nav).getByRole("button", { name: "More" })).toBeInTheDocument();
  });

  it("marks the current tab", () => {
    render({ route: "/app/projects/5/lines" });
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("opens the More sheet with News, Climate, Account, Home site, dark mode and Sign out", () => {
    render();
    userEvent.click(screen.getByRole("button", { name: "More" }));
    const sheet = screen.getByRole("list", { name: "More" });
    expect(within(sheet).getByRole("link", { name: "News" })).toHaveAttribute("href", "/app/news");
    expect(within(sheet).getByRole("link", { name: "Climate" })).toHaveAttribute("href", "/app/climate");
    expect(within(sheet).getByRole("link", { name: "Account" })).toHaveAttribute("href", "/app/account");
    expect(within(sheet).getByRole("link", { name: "Home site" })).toHaveAttribute("href", "/welcome");
    expect(within(sheet).getByRole("switch", { name: "Dark mode" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(within(sheet).queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("includes Admin in the More sheet for admins", () => {
    render({ authValue: buildAuthValue({ activeUser: { ...user, isAdmin: true } }) });
    userEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/app/admin");
  });

  it("toggles dark mode and signs out from the sheet", () => {
    const onLogout = jest.fn();
    render({ authValue: buildAuthValue({ activeUser: user, onLogout }) });
    userEvent.click(screen.getByRole("button", { name: "More" }));

    userEvent.click(screen.getByRole("switch", { name: "Dark mode" }));
    expect(screen.getByRole("switch", { name: "Dark mode" })).toHaveAttribute("aria-checked", "true");

    userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});
