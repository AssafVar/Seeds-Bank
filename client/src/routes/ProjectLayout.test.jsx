import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes, useOutletContext } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setViewport } from "../test-utils/mockMatchMedia";
import * as api from "../services/serverCalls.js";
import ProjectLayout from "./ProjectLayout.jsx";

jest.mock("../services/serverCalls.js", () => ({ getProjectOverview: jest.fn() }));

const Section = ({ name }) => {
  const ctx = useOutletContext();
  return (
    <div>
      section-{name} {ctx.userId}/{ctx.projectId} {ctx.project?.project_name}
      <button onClick={() => ctx.overview.setLines([])}>clear lines</button>
    </div>
  );
};

const tree = (
  <Routes>
    <Route path="/app/projects/:projectId" element={<ProjectLayout />}>
      <Route path="lines" element={<Section name="lines" />} />
      <Route path="fields" element={<Section name="fields" />} />
      <Route path="varieties" element={<Section name="varieties" />} />
      <Route path="traits" element={<Section name="traits" />} />
      <Route path="inventory" element={<Section name="inventory" />} />
    </Route>
    <Route path="/app/projects" element={<div>projects list</div>} />
  </Routes>
);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const lines = [
  { id: 1, name: "Roma-A", plantCount: 3, isFounders: false, populations: [{ id: 10 }, { id: 11 }] },
  { id: 2, name: "Founders", plantCount: 0, isFounders: true, populations: [] },
];
const overview = (over = {}) => ({ projectHeaders: { project_name: "Tomatoes" }, lines, ...over });
const render = (route = "/app/projects/p1/lines") => renderWithProviders(tree, { authValue, route });

beforeEach(() => {
  jest.resetAllMocks();
  api.getProjectOverview.mockResolvedValue(overview());
});

describe("ProjectLayout", () => {
  it("shows a page skeleton and no section while loading", () => {
    api.getProjectOverview.mockReturnValue(new Promise(() => {}));
    render();
    expect(screen.getByRole("status", { name: "Loading project" })).toBeInTheDocument();
    expect(screen.queryByText(/section-/)).not.toBeInTheDocument();
  });

  it("shows the breadcrumb, the name as h1, the stats and the section with its context", async () => {
    render();
    expect(await screen.findByRole("heading", { level: 1, name: "Tomatoes" })).toBeInTheDocument();
    expect(screen.getByText("3 plants · 1 line · 2 populations")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/app/projects");
    expect(screen.getByText("section-lines u1/p1 Tomatoes")).toBeInTheDocument();
  });

  it("shows a back link labelled Projects on a phone", async () => {
    setViewport(390);
    render();
    await screen.findByRole("heading", { level: 1, name: "Tomatoes" });
    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/app/projects");
    expect(screen.queryByRole("navigation", { name: "Breadcrumb" })).not.toBeInTheDocument();
  });

  it("keeps the stats live when a section changes the lines", async () => {
    render();
    await screen.findByText("3 plants · 1 line · 2 populations");
    userEvent.click(screen.getByRole("button", { name: "clear lines" }));
    expect(screen.getByText("0 plants · 0 lines · 0 populations")).toBeInTheDocument();
  });

  it.each([
    ["lines", "Lines & populations"],
    ["fields", "Fields"],
    ["varieties", "Varieties"],
    ["traits", "Traits"],
    ["inventory", "Inventory"],
  ])("selects the %s tab for its path", async (path, label) => {
    render(`/app/projects/p1/${path}`);
    expect(await screen.findByRole("tab", { name: label, selected: true })).toBeInTheDocument();
  });

  it("loads the overview once when moving between sections", async () => {
    // Plain links stand in for the tabs; the layout is the same parent route either way.
    renderWithProviders(
      <>
        {tree}
        <Link to="/app/projects/p1/fields">to fields</Link>
        <Link to="/app/projects/p1/varieties">to varieties</Link>
      </>,
      { authValue, route: "/app/projects/p1/lines" }
    );
    await screen.findByText(/section-lines/);
    userEvent.click(screen.getByRole("link", { name: "to fields" }));
    expect(await screen.findByText(/section-fields/)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Fields", selected: true })).toBeInTheDocument();
    userEvent.click(screen.getByRole("link", { name: "to varieties" }));
    expect(await screen.findByText(/section-varieties/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Tomatoes" })).toBeInTheDocument();
    expect(api.getProjectOverview).toHaveBeenCalledTimes(1);
  });

  it.each([[403], [404]])("shows no access for a %i, without the section", async (status) => {
    api.getProjectOverview.mockRejectedValue({ response: { status, data: { message: "secret" } } });
    render();
    expect(await screen.findByText("You do not have access to this project.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to projects" })).toHaveAttribute("href", "/app/projects");
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument();
    expect(screen.queryByText(/section-/)).not.toBeInTheDocument();
  });

  it("shows a failure with Retry that loads again", async () => {
    api.getProjectOverview.mockRejectedValueOnce(new Error("offline"));
    render();
    expect(await screen.findByText("Could not load this project. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.queryByText(/section-/)).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Tomatoes" })).toBeInTheDocument();
  });

  it("reloads when the project id changes", async () => {
    const Nav = () => <Link to="/app/projects/p2/lines">go p2</Link>;
    renderWithProviders(
      <>
        {tree}
        <Nav />
      </>,
      { authValue, route: "/app/projects/p1/lines" }
    );
    await screen.findByRole("heading", { level: 1, name: "Tomatoes" });
    api.getProjectOverview.mockResolvedValue(overview({ projectHeaders: { project_name: "Peppers" } }));
    userEvent.click(screen.getByRole("link", { name: "go p2" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Peppers" })).toBeInTheDocument();
    expect(api.getProjectOverview).toHaveBeenLastCalledWith("u1", "p2");
    expect(api.getProjectOverview).toHaveBeenCalledTimes(2);
  });
});
