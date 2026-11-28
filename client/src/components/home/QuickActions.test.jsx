import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import QuickActions from "./QuickActions";

const P = (id, name) => ({ projectId: id, projectName: name });

describe("QuickActions", () => {
  it("with no projects shows only New project", () => {
    const onNew = jest.fn();
    renderWithProviders(<QuickActions projects={[]} projectCount={0} onNewProject={onNew} />);
    userEvent.click(screen.getByRole("button", { name: "New project" }));
    expect(onNew).toHaveBeenCalled();
    expect(screen.queryByText("Add plant")).not.toBeInTheDocument();
    expect(screen.queryByText(/^Open /)).not.toBeInTheDocument();
  });

  it("with one project links Add plant straight to the add dialog", () => {
    renderWithProviders(<QuickActions projects={[P("p1", "Tomato 2026")]} projectCount={1} />);
    expect(screen.getByRole("link", { name: "Add plant" })).toHaveAttribute("href", "/app/projects/p1/lines?add=1");
    expect(screen.getByRole("link", { name: "Open Tomato 2026" })).toHaveAttribute("href", "/app/projects/p1/lines");
  });

  it("with several projects opens a menu, newest first, and offers All projects past 12", () => {
    const projects = [P("p2", "Pepper"), P("p1", "Tomato")];
    renderWithProviders(<QuickActions projects={projects} projectCount={14} />);
    expect(screen.getByRole("link", { name: "Open Pepper" })).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Add plant" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Pepper", "Tomato", "All projects"]);
    expect(items[0]).toHaveAttribute("href", "/app/projects/p2/lines?add=1");
    expect(items[2]).toHaveAttribute("href", "/app/projects");
  });

  it("has no All projects item when every project is listed", () => {
    renderWithProviders(<QuickActions projects={[P("a", "A"), P("b", "B")]} projectCount={2} />);
    userEvent.click(screen.getByRole("button", { name: "Add plant" }));
    expect(screen.queryByRole("menuitem", { name: "All projects" })).not.toBeInTheDocument();
  });
});
