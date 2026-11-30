import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import ProjectTabsBar from "./ProjectTabsBar.jsx";

describe("ProjectTabsBar", () => {
  it("renders the registry's built sections as links and selects the active one", () => {
    renderWithProviders(<ProjectTabsBar projectId="p1" value="fields" />);

    expect(screen.getByRole("tablist", { name: "Project sections" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Fields", selected: true })).toHaveAttribute("href", "/app/projects/p1/fields");
    expect(screen.getByRole("tab", { name: "Lines & populations" })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.getByRole("tab", { name: "Varieties" })).toHaveAttribute("href", "/app/projects/p1/varieties");
  });

  it("adds a tab for one extra registry entry and skips unbuilt ones", () => {
    const sections = [
      { id: "lines", label: "Plants", path: "lines", built: true },
      { id: "traits", label: "Traits", path: "traits", built: true },
      { id: "later", label: "Later", path: "later", built: false },
    ];
    renderWithProviders(<ProjectTabsBar projectId="p1" value="traits" sections={sections} />);

    expect(screen.getByRole("tab", { name: "Traits", selected: true })).toHaveAttribute("href", "/app/projects/p1/traits");
    expect(screen.queryByRole("tab", { name: "Later" })).not.toBeInTheDocument();
  });

  it("is sticky with an opaque background", () => {
    renderWithProviders(<ProjectTabsBar projectId="p1" value="lines" />);
    const bar = screen.getByRole("tablist", { name: "Project sections" }).closest(".MuiTabs-root").parentElement;
    const style = window.getComputedStyle(bar);
    expect(style.position).toBe("sticky");
    expect(style.backgroundColor).not.toBe("");
    expect(style.backgroundColor).not.toBe("transparent");
  });

  it("encodes the project id in the link", () => {
    renderWithProviders(<ProjectTabsBar projectId="a/b" value="lines" />);
    expect(screen.getByRole("tab", { name: "Lines & populations" })).toHaveAttribute("href", "/app/projects/a%2Fb/lines");
  });
});
