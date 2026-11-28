import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setViewport } from "../test-utils/mockMatchMedia";
import Rail from "./Rail";

const authValue = buildAuthValue({ activeUser: { userId: "u1", userName: "Casey", token: "t" } });
const renderRail = (options = {}, ui = <Rail />) =>
  renderWithProviders(ui, { authValue, route: "/app", ...options });

describe("Rail", () => {
  beforeEach(() => localStorage.clear());

  it("is expanded by default at 1280px and wider, with labels, groups and the registry items", () => {
    renderRail();
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    ["Home", "Projects", "Fields", "News", "Climate"].forEach((label) =>
      expect(within(nav).getByRole("link", { name: label })).toBeInTheDocument()
    );
    expect(within(nav).queryByRole("link", { name: "Admin" })).not.toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: /traits/i })).not.toBeInTheDocument();
    expect(screen.getByText("Reference")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-expanded", "true");
  });

  it("shows Admin for an admin", () => {
    renderRail({ authValue: buildAuthValue({ activeUser: { userId: "u1", token: "t", isAdmin: true } }) });
    expect(screen.getByRole("link", { name: "Admin" })).toHaveAttribute("href", "/app/admin");
  });

  it("marks the current section with aria-current=page", () => {
    renderRail({ route: "/app/projects/5/fields" });
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current");
  });

  it("collapses with the toggle, keeps accessible names, and remembers the choice across a remount", () => {
    const { unmount } = renderRail();
    userEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    expect(screen.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("link", { name: "Projects" })).toBeInTheDocument();
    expect(screen.queryByText("Reference")).not.toBeInTheDocument();
    expect(localStorage.getItem("sb.rail")).toBe("collapsed");

    unmount();
    renderRail();
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it("shows a tooltip with the label on hover when collapsed", async () => {
    localStorage.setItem("sb.rail", "collapsed");
    renderRail();
    userEvent.hover(screen.getByRole("link", { name: "Fields" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Fields");
  });

  it("toggles with [ but ignores it while typing in a field", () => {
    renderRail({}, (
      <>
        <Rail />
        <input aria-label="search" />
      </>
    ));
    fireEvent.keyDown(screen.getByLabelText("search"), { key: "[" });
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "[" });
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
  });

  it("ignores a garbage stored value and falls back to expanded", () => {
    localStorage.setItem("sb.rail", "<b>x</b>");
    renderRail();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
  });

  describe("below 1280px", () => {
    beforeEach(() => setViewport(1100));

    it("is always collapsed, even when the saved choice is expanded", () => {
      localStorage.setItem("sb.rail", "expanded");
      renderRail();
      expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeInTheDocument();
    });

    it("expands as an overlay that closes on Escape and is never persisted", async () => {
      renderRail();
      userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));

      const collapse = await screen.findByRole("button", { name: "Collapse sidebar" });
      expect(collapse).toBeInTheDocument();
      expect(screen.getByText("Seeds Bank")).toBeInTheDocument();

      userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("button", { name: "Collapse sidebar" })).not.toBeInTheDocument());
      expect(localStorage.getItem("sb.rail")).toBeNull();
    });

    it("closes the overlay when the viewport grows to the wide layout", async () => {
      renderRail();
      userEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
      await screen.findByRole("button", { name: "Collapse sidebar" });

      act(() => setViewport(1400));
      expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
      expect(screen.getAllByRole("navigation")).toHaveLength(1);
    });
  });

  it("renders injected items, so one registry entry is enough to add a section", () => {
    const Icon = () => <svg />;
    renderRail({}, (
      <Rail items={[{ id: "x", label: "Extra", icon: Icon, to: "/app/extra", group: "main", match: { path: "/app/extra" } }]} />
    ));
    expect(screen.getByRole("link", { name: "Extra" })).toHaveAttribute("href", "/app/extra");
    expect(screen.queryByRole("link", { name: "Projects" })).not.toBeInTheDocument();
  });

  it("opens the account menu from the avatar", () => {
    renderRail();
    userEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("menuitem", { name: "Sign out" })).toBeInTheDocument();
  });
});
