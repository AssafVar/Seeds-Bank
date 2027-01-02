import { useEffect } from "react";
import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import ColorModeProvider from "../components/ColorModeProvider";
import authContext from "../contexts/AuthContext";
import { aiRunStore } from "../libs/aiRunStore";
import { buildAuthValue, renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setViewport } from "../test-utils/mockMatchMedia";
import AppShell from "./AppShell";

// The shell now holds the photo provider, which imports the server calls.
jest.mock("../services/serverCalls.js", () => require("../test-utils/serverCallsMock").mockServerCalls(["getLatestPlantAiRun", "getAiRun"]));
const api = require("../services/serverCalls.js");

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

describe("AppShell and the AI runs held in memory", () => {
  const ctx = { userId: "u1", projectId: "p1", plantId: "pl1" };
  const Tree = ({ user }) => (
    <MemoryRouter initialEntries={["/app/projects/p1/lines"]}>
      <ColorModeProvider>
        <authContext.Provider value={buildAuthValue({ activeUser: user })}>{tree}</authContext.Provider>
      </ColorModeProvider>
    </MemoryRouter>
  );
  afterEach(() => aiRunStore.reset());

  it("does not wipe what the new person's screens read at their first render", async () => {
    api.getLatestPlantAiRun.mockResolvedValue({ id: "mine", status: "queued" });
    function Probe() {
      useEffect(() => {
        aiRunStore.loadLatest(ctx);
      }, []);
      return <p>Probe</p>;
    }
    const probeTree = (
      <Routes>
        <Route path="/app" element={<AppShell />}>
          <Route path="projects/:projectId/lines" element={<Probe />} />
        </Route>
      </Routes>
    );
    const Wrap = ({ user }) => (
      <MemoryRouter initialEntries={["/app/projects/p1/lines"]}>
        <ColorModeProvider>
          <authContext.Provider value={buildAuthValue({ activeUser: user })}>{probeTree}</authContext.Provider>
        </ColorModeProvider>
      </MemoryRouter>
    );
    const { rerender } = rtlRender(<Wrap user={{ userId: "u1", token: "t" }} />);
    await waitFor(() => expect(aiRunStore.getSnapshot("p1|pl1").run?.id).toBe("mine"));
    api.getLatestPlantAiRun.mockResolvedValue({ id: "theirs", status: "queued" });
    rerender(<Wrap user={{ userId: "u2", token: "t" }} />);
    await waitFor(() => expect(aiRunStore.getSnapshot("p1|pl1").run?.id).toBe("theirs"));
  });

  it("forgets the runs when another person signs in or the person signs out, and keeps them otherwise", () => {
    const { rerender } = rtlRender(<Tree user={{ userId: "u1", token: "t" }} />);
    aiRunStore.setRun(ctx, { id: "r1", status: "queued" });
    rerender(<Tree user={{ userId: "u1", token: "t2" }} />);
    expect(aiRunStore.getSnapshot("p1|pl1").run?.id).toBe("r1");
    rerender(<Tree user={{ userId: "u2", token: "t" }} />);
    expect(aiRunStore.getSnapshot("p1|pl1").run).toBeUndefined();
    aiRunStore.setRun(ctx, { id: "r2", status: "queued" });
    rerender(<Tree user={null} />);
    expect(aiRunStore.getSnapshot("p1|pl1").run).toBeUndefined();
  });
});
