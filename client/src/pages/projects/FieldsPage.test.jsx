import { screen } from "@testing-library/react";
import { buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { renderProjectRoutes } from "../../test-utils/renderProjectRoutes.jsx";
import { getProjectOverview } from "../../services/serverCalls.js";

jest.mock("../../services/serverCalls.js", () => ({
  getProjectOverview: jest.fn(),
}));

// FieldsList has its own dedicated test coverage (it pulls in leaflet-based
// map drawing widgets, out of scope here) - stub it so this file can focus
// on how the Fields section sits inside the project layout.
jest.mock("../../components/projects/FieldsList.jsx", () => ({ userId, projectId }) => (
  <div>Fields list for {userId}/{projectId}</div>
));
jest.mock("../../components/projects/ProjectItem.jsx", () => () => <div>item</div>);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const renderOptions = { authValue, route: "/app/projects/p1/fields" };
const projectHeaders = { project_name: "Tomatoes", project_id: "p1" };

describe("FieldsPage inside the project layout", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("shows the layout skeleton while the project is loading", () => {
    getProjectOverview.mockReturnValue(new Promise(() => {}));
    renderProjectRoutes(renderOptions);
    expect(screen.getByRole("status", { name: "Loading project" })).toBeInTheDocument();
    expect(screen.queryByText(/Fields list/)).not.toBeInTheDocument();
  });

  it("renders the header, the Fields tab selected, and the fields list from the context ids", async () => {
    getProjectOverview.mockResolvedValue({ projectHeaders, lines: [] });
    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("heading", { level: 1, name: "Tomatoes" })).toBeInTheDocument();
    expect(getProjectOverview).toHaveBeenCalledTimes(1);
    expect(getProjectOverview).toHaveBeenCalledWith("u1", "p1");
    expect(screen.getByRole("tab", { name: "Fields", selected: true })).toBeInTheDocument();
    expect(screen.getByText("Fields list for u1/p1")).toBeInTheDocument();
  });

  it("shows the no-access message and no fields list when the project is not available", async () => {
    getProjectOverview.mockRejectedValue({ response: { status: 404 } });
    renderProjectRoutes(renderOptions);

    expect(await screen.findByText("You do not have access to this project.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to projects" })).toHaveAttribute("href", "/app/projects");
    expect(screen.queryByText(/Fields list/)).not.toBeInTheDocument();
  });
});
