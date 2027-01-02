import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders";
import { installMatchMedia, resetMatchMedia, setViewport } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls";
import AppHomePage from "./AppHomePage";

jest.mock("../../services/serverCalls", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getHomeSummary", "getNews", "createNewProject"])
);

const project = (over = {}) => ({
  projectId: "p1", projectName: "Tomato Heirloom 2026", plantType: "Tomato",
  plantCount: 312, lineCount: 4, populationCount: 6, updatedAt: "2026-11-27T10:00:00Z", ...over,
});
const summary = (over = {}) => ({
  projectCount: 2,
  plantCount: 524,
  projects: [project(), project({ projectId: "p2", projectName: "Pepper Trial", plantCount: 212, lineCount: 1, populationCount: 1 })],
  recentActivity: [
    { type: "plant", at: "2026-11-27T09:00:00Z", projectId: "p1", projectName: "Tomato Heirloom 2026", tag: "RA-F3-014", lineName: "Roma-A", kind: "F", generation: 3 },
    { type: "fieldLog", at: "2026-11-26T09:00:00Z", projectId: "p1", projectName: "Tomato Heirloom 2026", fieldName: "North-2", hoursWorked: 6 },
  ],
  ...over,
});
const empty = () => ({ projectCount: 0, plantCount: 0, projects: [], recentActivity: [] });

const authValue = buildAuthValue({ activeUser: { userId: "u1", userName: "Assaf" } });
const renderHome = (value = authValue) => renderWithProviders(<AppHomePage />, { authValue: value, route: "/app" });

beforeEach(() => {
  jest.resetAllMocks();
  installMatchMedia();
  api.getNews.mockResolvedValue([{ id: 1, title: "Late blight lines released", createdAt: "2026-11-26T00:00:00Z" }]);
});
afterEach(resetMatchMedia);

describe("AppHomePage", () => {
  it("shows a loading status first", () => {
    api.getHomeSummary.mockReturnValue(new Promise(() => {}));
    renderHome();
    expect(screen.getByRole("status", { name: "Loading your projects" })).toBeInTheDocument();
  });

  it("lists the projects with plant counts, activity and reference cards", async () => {
    api.getHomeSummary.mockResolvedValue(summary());
    renderHome();
    expect(await screen.findByRole("heading", { level: 1, name: /^Good (morning|afternoon|evening), Assaf$/ })).toBeInTheDocument();
    expect(screen.getByText(/2 projects, 524 plants$/)).toBeInTheDocument();
    const projectLink = screen.getByRole("link", { name: /Tomato Heirloom 2026 312/ });
    expect(projectLink).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.getByRole("link", { name: /Pepper Trial 212/ })).toBeInTheDocument();
    expect(screen.getByText("Added plant RA-F3-014")).toBeInTheDocument();
    expect(screen.getByText("Logged 6 h on North-2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All projects" })).toHaveAttribute("href", "/app/projects");
    expect(await screen.findByText("Late blight lines released")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Climate/ })).toHaveAttribute("href", "/app/climate");
    expect(screen.getByText(/Plants to rank, lines to cross/)).toBeInTheDocument();
  });

  it("shows the AI's results between the greeting and the projects", async () => {
    api.getHomeSummary.mockResolvedValue(summary({
      aiRuns: [{ runId: "a1", status: "done", projectId: "p1", projectName: "Tomato Heirloom 2026", populationId: 7, lineName: "Roma", kind: "F", generation: 2, total: 6, scored: 6, failed: 0, finishedAt: "2026-11-27T10:00:00Z" }],
    }));
    renderHome();
    await screen.findByRole("heading", { name: "From the AI" });
    const order = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(order.indexOf("From the AI")).toBe(1);
    expect(order.indexOf("My projects")).toBe(2);
  });

  it("makes exactly one summary call, for the signed-in user", async () => {
    api.getHomeSummary.mockResolvedValue(summary());
    renderHome();
    await screen.findByText("My projects");
    expect(api.getHomeSummary).toHaveBeenCalledTimes(1);
    expect(api.getHomeSummary).toHaveBeenCalledWith("u1");
  });

  it("offers Open {name} for the most recent project", async () => {
    api.getHomeSummary.mockResolvedValue(summary());
    renderHome();
    expect(await screen.findByRole("link", { name: "Open Tomato Heirloom 2026" })).toHaveAttribute("href", "/app/projects/p1/lines");
  });

  it("shows the welcome state, not an error, when there are no projects", async () => {
    api.getHomeSummary.mockResolvedValue(empty());
    renderHome();
    expect(await screen.findByRole("heading", { name: "Welcome, Assaf" })).toBeInTheDocument();
    expect(screen.getByText("You have no projects yet.")).toBeInTheDocument();
    expect(screen.getByText("Start your first project")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New project" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read breeding news" })).toHaveAttribute("href", "/app/news");
    expect(screen.getByText("1. Founders")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows an error with Retry, never the empty state, and recovers", async () => {
    api.getHomeSummary.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(summary());
    renderHome();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not load your projects. Check your connection and try again. Nothing was changed.");
    expect(screen.queryByText("Start your first project")).not.toBeInTheDocument();
    userEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Pepper Trial")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows the no-activity text when the feed is empty", async () => {
    api.getHomeSummary.mockResolvedValue(summary({ recentActivity: [] }));
    renderHome();
    expect(await screen.findByText("No activity yet. Add your first plant to see it here.")).toBeInTheDocument();
  });

  it.each([
    ["rejects", () => api.getNews.mockRejectedValue(new Error("x"))],
    ["returns undefined", () => api.getNews.mockResolvedValue(undefined)],
    ["returns an empty list", () => api.getNews.mockResolvedValue([])],
  ])("still renders the page when News %s", async (_n, setup) => {
    setup();
    api.getHomeSummary.mockResolvedValue(summary());
    renderHome();
    expect(await screen.findByText("Pepper Trial")).toBeInTheDocument();
    expect(await screen.findByText("Breeding news")).toBeInTheDocument();
    expect(screen.getByText("Open News", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("renders the same for an admin as for a breeder", async () => {
    api.getHomeSummary.mockResolvedValue(summary());
    renderHome(buildAuthValue({ activeUser: { userId: "adm", userName: "Admin", isAdmin: true } }));
    expect(await screen.findByText("Pepper Trial")).toBeInTheDocument();
    expect(api.getHomeSummary).toHaveBeenCalledWith("adm");
    expect(screen.getByRole("heading", { name: "My projects" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Tomato Heirloom 2026" })).toBeInTheDocument();
  });

  it("uses project cards on a phone", async () => {
    setViewport(390);
    api.getHomeSummary.mockResolvedValue(summary());
    renderHome();
    expect(await screen.findByText("4 lines · 6 populations")).toBeInTheDocument();
    expect(screen.getByText("1 line · 1 population")).toBeInTheDocument();
    expect(screen.queryByText("Project")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New project" })).toBeInTheDocument();
  });

  it("opens the new project dialog and does not reload when it is cancelled", async () => {
    api.getHomeSummary.mockResolvedValue(empty());
    renderHome();
    userEvent.click(await screen.findByRole("button", { name: "New project" }));
    expect(await screen.findByRole("heading", { name: "New project" })).toBeInTheDocument();

    userEvent.keyboard("{esc}");

    await waitFor(() => expect(screen.queryByRole("heading", { name: "New project" })).not.toBeInTheDocument());
    expect(api.getHomeSummary).toHaveBeenCalledTimes(1);
  });

  it("reloads the summary after a project is created", async () => {
    api.getHomeSummary.mockResolvedValue(empty());
    api.createNewProject.mockResolvedValue({ project_id: "p9" });
    renderHome();
    userEvent.click(await screen.findByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    api.getHomeSummary.mockResolvedValue(summary());

    userEvent.type(within(dialog).getByLabelText(/Project name/), "Pepper Trial");
    userEvent.type(within(dialog).getByLabelText(/Plant type/), "Pepper");
    userEvent.click(within(dialog).getByRole("button", { name: "Create project" }));

    await waitFor(() => expect(api.getHomeSummary).toHaveBeenCalledTimes(2));
    expect(api.createNewProject).toHaveBeenCalledWith("u1", "Pepper Trial", "Pepper");
    expect(await screen.findByText("Pepper Trial")).toBeInTheDocument();
  });
});
