import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setViewport } from "../test-utils/mockMatchMedia";
import AppShell from "./AppShell";

// The shell now holds the photo provider, which imports the server calls.
jest.mock("../services/serverCalls.js", () => require("../test-utils/serverCallsMock").mockServerCalls([]));

const tree = (
  <Routes>
    <Route path="/app" element={<AppShell />}>
      <Route path="projects/:projectId/score" element={<Link to="/app/projects/p1/lines">Leave</Link>} />
      <Route path="projects/:projectId/lines" element={<p>Plants</p>} />
    </Route>
  </Routes>
);
const render = (route) => renderWithProviders(tree, { authValue: buildAuthValue({ activeUser: { userId: "u1", token: "t" } }), route });

describe("AppShell bottom bar", () => {
  afterEach(() => setViewport(1280));

  it("is hidden on phones during a scoring session and returns on exit", () => {
    setViewport(390);
    render("/app/projects/p1/score");
    expect(screen.queryByRole("navigation", { name: "Main navigation" })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("link", { name: "Leave" }));
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
  });

  it("is shown on phones elsewhere", () => {
    setViewport(390);
    render("/app/projects/p1/lines");
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();
  });
});
