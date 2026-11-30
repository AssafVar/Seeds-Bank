import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { getFieldBoard, getRecentWorkLogs } from "../../services/serverCalls";
import FieldsIndexPage from "./FieldsIndexPage.jsx";

jest.mock("../../services/serverCalls", () => ({
  getFieldBoard: jest.fn(),
  getRecentWorkLogs: jest.fn(),
}));

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const field = (id, name, projectId, projectName, extra = {}) => ({
  id, name, projectId, projectName, isContainer: false, status: "growing", variety: "Roma",
  sowingDate: "2026-03-01T00:00:00", harvestDate: "2026-08-01T00:00:00", attention: [], subFields: [], ...extra,
});
const board = (overrides = {}) => ({
  items: [
    field(1, "Bench", "p2", "Basil"),
    field(2, "North", "p1", "Tomato", { isContainer: true, status: "planning", subFields: [field(3, "N-A", "p1", "Tomato", { status: "sown" })] }),
    field(4, "Glasshouse", "p1", "Tomato", { attention: ["no-sowing-date"], sowingDate: null }),
  ],
  totalCount: 3, page: 1, pageSize: 20, totalPages: 1, projectCount: 2,
  attentionCount: 1,
  attention: [{ fieldId: 4, fieldName: "Glasshouse", topFieldId: 4, topFieldName: "Glasshouse", projectId: "p1", projectName: "Tomato", codes: ["no-sowing-date"] }],
  ...overrides,
});
const logs = [
  { id: 7, workDate: "2026-06-01T00:00:00", hoursWorked: 3, workerName: "Omar K", note: null, fieldId: 1, fieldName: "Bench", topFieldId: 1, topFieldName: "Bench", projectId: "p2", projectName: "Basil" },
];

beforeEach(() => {
  jest.clearAllMocks();
  getFieldBoard.mockResolvedValue(board());
  getRecentWorkLogs.mockResolvedValue(logs);
});

describe("FieldsIndexPage (/app/fields)", () => {
  it("shows every project's fields on one board, grouped by project, with what needs a look and the latest work", async () => {
    renderWithProviders(<FieldsIndexPage />, { authValue, route: "/app/fields" });

    const list = await screen.findByRole("list", { name: "Season board, all projects" });
    expect(getFieldBoard).toHaveBeenCalledWith("u1", { projectId: undefined, page: 1, pageSize: 20 });
    expect(getRecentWorkLogs).toHaveBeenCalledWith("u1", { projectId: undefined, limit: 8 });
    expect(screen.getByRole("heading", { level: 1, name: "Fields" })).toBeInTheDocument();
    expect(screen.getByText("3 fields across 2 projects · 1 needs a look")).toBeInTheDocument();

    const links = within(list).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")]);
    expect(links).toEqual([
      ["Basil", "/app/projects/p2/fields"],
      ["Bench", "/app/projects/p2/fields/1"],
      ["Tomato", "/app/projects/p1/fields"],
      ["North", "/app/projects/p1/fields/2"],
      ["Glasshouse", "/app/projects/p1/fields/4"],
    ]);
    // A container's row rolls up its sub-fields; sub-fields are not listed here.
    expect(within(list).getByText("Sown · 1 sub-field")).toBeInTheDocument();
    expect(within(list).queryByText("N-A")).not.toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Glasshouse has no sowing date" })).toHaveAttribute("href", "/app/projects/p1/fields/4?tab=data");
    expect(screen.getByRole("heading", { name: "Latest work, all fields" })).toBeInTheDocument();
    expect(screen.getByText("Bench · Basil · 3 h")).toBeInTheDocument();
  });

  it("points to the projects when there are no fields", async () => {
    getFieldBoard.mockResolvedValue(board({ items: [], totalCount: 0, projectCount: 0, attentionCount: 0, attention: [] }));
    renderWithProviders(<FieldsIndexPage />, { authValue, route: "/app/fields" });

    expect(await screen.findByRole("heading", { name: "No fields yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to projects" })).toHaveAttribute("href", "/app/projects");
  });

  it("shows a skeleton while loading, then an error with Retry", async () => {
    getFieldBoard.mockRejectedValueOnce(new Error("down"));
    renderWithProviders(<FieldsIndexPage />, { authValue, route: "/app/fields" });

    expect(screen.getByRole("status", { name: "Loading fields" })).toBeInTheDocument();
    userEvent.click(await screen.findByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("list", { name: "Season board, all projects" })).toBeInTheDocument();
    expect(getFieldBoard).toHaveBeenCalledTimes(2);
  });

  it("pages through the board from the URL", async () => {
    getFieldBoard.mockResolvedValue(board({ totalCount: 45, totalPages: 3, page: 2 }));
    renderWithProviders(<FieldsIndexPage />, { authValue, route: "/app/fields?page=2" });

    await screen.findByRole("list", { name: "Season board, all projects" });
    expect(getFieldBoard).toHaveBeenCalledWith("u1", { projectId: undefined, page: 2, pageSize: 20 });

    userEvent.click(screen.getByRole("button", { name: "Go to page 3" }));

    await waitFor(() => expect(getFieldBoard).toHaveBeenLastCalledWith("u1", { projectId: undefined, page: 3, pageSize: 20 }));
  });

  it("says when more fields need a look than are listed", async () => {
    getFieldBoard.mockResolvedValue(board({ attentionCount: 14 }));
    renderWithProviders(<FieldsIndexPage />, { authValue, route: "/app/fields" });

    expect(await screen.findByRole("heading", { name: "14 fields need a look" })).toBeInTheDocument();
    expect(screen.getByText("Showing the 1 most urgent of 14.")).toBeInTheDocument();
  });
});
