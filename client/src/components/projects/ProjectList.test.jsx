import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders, buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { getUserProjectsList, createNewProject } from "../../services/serverCalls.js";
import UserProjectsPage from "../../pages/projects/UserProjectsPage.jsx";
import ProjectList from "./ProjectList.jsx";
import { formatDate, sortProjects } from "./ProjectsTable.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getUserProjectsList", "createNewProject"])
);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });

const projects = [
  { project_id: "p1", project_name: "Tomatoes", plant_type: "Vegetable", start_date: "2026-03-01", last_update: "2026-11-01" },
  { project_id: "p2", project_name: "Peppers", plant_type: "Pepper", start_date: "2026-04-10", last_update: "2026-11-20" },
  { project_id: "p 3", project_name: "Aubergines", plant_type: "Vegetable", start_date: "2026-05-05", last_update: "2026-11-01" },
];

const setViewport = (width) => {
  window.matchMedia = (query) => {
    const max = /max-width:\s*([\d.]+)px/.exec(query);
    return {
      matches: max ? width <= parseFloat(max[1]) : false,
      media: query,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  };
};

const renderPage = () => renderWithProviders(<UserProjectsPage />, { authValue });

describe("ProjectList", () => {
  beforeEach(() => setViewport(1280));
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("loads the active user's projects as a table with links to each project", async () => {
    getUserProjectsList.mockResolvedValue(projects);

    renderWithProviders(<ProjectList />, { authValue });

    expect(screen.getByRole("status", { name: "Loading your projects" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Tomatoes" })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(getUserProjectsList).toHaveBeenCalledWith("u1");
    expect(screen.getByRole("link", { name: "Aubergines" })).toHaveAttribute("href", "/app/projects/p%203/lines");
    expect(screen.getByRole("columnheader", { name: "Last updated" })).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("sorts by last update, newest first, then by name", async () => {
    getUserProjectsList.mockResolvedValue(projects);

    renderWithProviders(<ProjectList />, { authValue });
    await screen.findByRole("link", { name: "Peppers" });

    const names = screen.getAllByRole("link").map((a) => a.textContent);
    expect(names).toEqual(["Peppers", "Aubergines", "Tomatoes"]);
  });

  it("sortProjects does not mutate its input and formatDate ignores the time zone", () => {
    const input = [...projects];
    sortProjects(input);
    expect(input).toEqual(projects);
    expect(formatDate("2026-03-01")).toBe("1 Mar 2026");
    expect(formatDate(undefined)).toBe("");
  });

  it("shows a list of links on a phone", async () => {
    setViewport(390);
    getUserProjectsList.mockResolvedValue(projects);

    renderWithProviders(<ProjectList />, { authValue });

    expect(await screen.findByRole("link", { name: /Tomatoes/ })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the empty state with a New project action that opens the dialog", async () => {
    getUserProjectsList.mockResolvedValue([]);

    renderPage();

    expect(await screen.findByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    userEvent.click(screen.getAllByRole("button", { name: "New project" })[1]);
    expect(await screen.findByRole("dialog", { name: "New project" })).toBeInTheDocument();
  });

  it("shows an error with Retry and loads again", async () => {
    getUserProjectsList.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(projects);

    renderWithProviders(<ProjectList />, { authValue });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load your projects. Check your connection and try again. Nothing was changed."
    );
    userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Tomatoes" })).toBeInTheDocument();
    expect(getUserProjectsList).toHaveBeenCalledTimes(2);
  });

  it("creates a project from the dialog, closes it and refetches the list", async () => {
    getUserProjectsList.mockResolvedValue([]);
    createNewProject.mockResolvedValue({});

    renderPage();
    await screen.findByRole("heading", { name: "No projects yet" });

    userEvent.click(screen.getAllByRole("button", { name: "New project" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    userEvent.type(within(dialog).getByLabelText(/Project name/), "Cucumbers");
    userEvent.type(within(dialog).getByLabelText(/Plant type/), "Vegetable{enter}");

    await waitFor(() => expect(createNewProject).toHaveBeenCalledWith("u1", "Cucumbers", "Vegetable"));
    await waitFor(() => expect(getUserProjectsList).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the dialog open with the message when creating fails, and does not refetch", async () => {
    getUserProjectsList.mockResolvedValue(projects);
    createNewProject.mockRejectedValue({ response: { status: 400, data: { message: "A project with this name already exists." } } });

    renderPage();
    await screen.findByRole("link", { name: "Tomatoes" });

    userEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    userEvent.type(within(dialog).getByLabelText(/Project name/), "Tomatoes");
    userEvent.type(within(dialog).getByLabelText(/Plant type/), "Vegetable");
    userEvent.click(within(dialog).getByRole("button", { name: "Create project" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("A project with this name already exists.");
    expect(screen.getByRole("dialog", { name: "New project" })).toBeInTheDocument();
    expect(getUserProjectsList).toHaveBeenCalledTimes(1);
    expect(within(dialog).getByRole("button", { name: "Create project" })).toBeEnabled();
  });

  it("cancelling the dialog does not refetch", async () => {
    getUserProjectsList.mockResolvedValue(projects);

    renderPage();
    await screen.findByRole("link", { name: "Tomatoes" });

    userEvent.click(screen.getByRole("button", { name: "New project" }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });
    expect(within(dialog).getByRole("button", { name: "Create project" })).toBeDisabled();
    userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(createNewProject).not.toHaveBeenCalled();
    expect(getUserProjectsList).toHaveBeenCalledTimes(1);
  });
});
