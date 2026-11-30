import { screen, waitFor, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { getFields, createField, getFieldBoard, getRecentWorkLogs } from "../../services/serverCalls";
import FieldsList from "./FieldsList.jsx";

jest.mock("../../services/serverCalls", () => ({
  getFields: jest.fn(),
  createField: jest.fn(),
  getFieldBoard: jest.fn(),
  getRecentWorkLogs: jest.fn(),
}));

// The card list is the "List" view; the season board is the default.
const LIST = { route: "/app/projects/p1/fields?view=list" };

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

// These pull in leaflet-based map drawing, out of scope for a unit test -
// FieldsList's own field CRUD/listing/pagination logic is what's under test
// here. Each stub exposes a button that fires onFinish with a fixed shape,
// so tests can simulate "finished drawing" without a real canvas/map.
jest.mock("./FieldDrawingCanvas.jsx", () => ({ onFinish }) => (
  <button onClick={() => onFinish([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }])}>drawing-canvas-finish</button>
));
jest.mock("./FieldMapDrawing.jsx", () => ({ onFinish }) => (
  <button onClick={() => onFinish([{ lat: 1, lng: 1 }, { lat: 2, lng: 1 }, { lat: 2, lng: 2 }])}>map-drawing-finish</button>
));

const paged = (items, overrides = {}) => ({
  items,
  totalCount: items.length,
  page: 1,
  pageSize: 12,
  totalPages: 1,
  ...overrides,
});

afterEach(() => {
  jest.clearAllMocks();
});

beforeEach(() => {
  getFields.mockResolvedValue(paged([]));
});

describe("FieldsList", () => {
  it("shows empty-state copy when the project has no fields", async () => {
    getFields.mockResolvedValue(paged([]));

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);

    expect(await screen.findByText("No fields yet. Add one to plan a planting layout.")).toBeInTheDocument();
  });

  // Standalone fields with their own spacing can no longer be created (every
  // new field is a boundary-only container) but pre-existing ones should
  // still display correctly.
  it("lists a legacy standalone field", async () => {
    getFields.mockResolvedValue(
      paged([
        { id: 1, name: "North plot", plantSpacing: 0.3, rowSpacing: 0.5, shapeType: "rectangle", area: 50, totalCapacity: 100, parentFieldId: null },
      ])
    );

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);

    expect(await screen.findByText("North plot")).toBeInTheDocument();
    expect(screen.getByText(/50\.0m² · 100 plants/)).toBeInTheDocument();
  });

  it("links each field card to its notebook page, and lists no sub-fields inline", async () => {
    getFields.mockResolvedValue(
      paged([
        { id: 1, name: "Big block", plantSpacing: null, area: 200, totalCapacity: 0, parentFieldId: null },
        { id: 2, name: "Sub plot A", plantSpacing: 0.5, rowSpacing: 0.5, status: "growing", variety: "Tomato", area: 20, totalCapacity: 40, parentFieldId: 1 },
      ])
    );

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);

    const link = await screen.findByRole("link", { name: /Big block/ });
    expect(link).toHaveAttribute("href", "/app/projects/p1/fields/1");
    expect(screen.getByText("200m² boundary · 1 sub-field")).toBeInTheDocument();
    expect(screen.queryByText("Sub plot A")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Rename|Delete|Expand/ })).not.toBeInTheDocument();
  });

  it("shows a container's total sub-field capacity and status breakdown without expanding", async () => {
    getFields.mockResolvedValue(
      paged([
        { id: 1, name: "Big block", plantSpacing: null, area: 200, totalCapacity: 0, parentFieldId: null },
        { id: 2, name: "Sub plot A", plantSpacing: 0.5, rowSpacing: 0.5, status: "growing", area: 20, totalCapacity: 40, parentFieldId: 1 },
        { id: 3, name: "Sub plot B", plantSpacing: 0.5, rowSpacing: 0.5, status: "growing", area: 20, totalCapacity: 30, parentFieldId: 1 },
        { id: 4, name: "Sub plot C", plantSpacing: 0.5, rowSpacing: 0.5, status: "harvested", area: 20, totalCapacity: 10, parentFieldId: 1 },
      ])
    );

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);

    expect(await screen.findByText("80 plants total")).toBeInTheDocument();
    expect(screen.getByText("2 growing")).toBeInTheDocument();
    expect(screen.getByText("1 harvested")).toBeInTheDocument();
  });

  it("shows pagination controls only when there is more than one page", async () => {
    getFields.mockResolvedValue(
      paged([{ id: 1, name: "Field A", plantSpacing: null, area: 10, totalCapacity: 0, parentFieldId: null }], {
        totalPages: 3,
      })
    );

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);
    await screen.findByText("Field A");

    expect(screen.getByRole("button", { name: "Go to page 2" })).toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Go to page 2" }));

    await waitFor(() => expect(getFields).toHaveBeenLastCalledWith("u1", "p1", 2, 12));
  });

  describe("Add Field", () => {
    it("shows only one Add Field button", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      expect(screen.getAllByRole("button", { name: "Add Field" })).toHaveLength(1);
    });

    it("defaults to positioning on a map and switches to drawing without a map", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      userEvent.click(screen.getByRole("button", { name: "Add Field" }));

      expect(screen.getByRole("button", { name: "map-drawing-finish" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "drawing-canvas-finish" })).not.toBeInTheDocument();

      userEvent.click(screen.getByRole("button", { name: "Draw without a map" }));

      expect(screen.getByRole("button", { name: "drawing-canvas-finish" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "map-drawing-finish" })).not.toBeInTheDocument();
    });

    it("shows a validation error instead of submitting with no name or boundary", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      userEvent.click(screen.getByRole("button", { name: "Add Field" }));
      userEvent.click(screen.getByRole("button", { name: "Create" }));

      expect(await screen.findByText("Please enter a name")).toBeInTheDocument();
      expect(createField).not.toHaveBeenCalled();
    });

    it("creates a GPS field with geoVertices when positioned on a map", async () => {
      getFields.mockResolvedValueOnce(paged([]));
      createField.mockResolvedValue({ id: 1, name: "Big block", plantSpacing: null, parentFieldId: null, area: 100, vertices: [], geoVertices: [{ lat: 1, lng: 1 }] });
      getFields.mockResolvedValueOnce(
        paged([{ id: 1, name: "Big block", plantSpacing: null, parentFieldId: null, area: 100, totalCapacity: 0 }])
      );

      renderWithProviders(<><FieldsList userId="u1" projectId="p1" /><LocationProbe /></>, LIST);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      userEvent.click(screen.getByRole("button", { name: "Add Field" }));
      userEvent.type(screen.getByLabelText("Field name"), "Big block");
      userEvent.click(screen.getByRole("button", { name: "map-drawing-finish" }));
      userEvent.click(screen.getByRole("button", { name: "Create" }));

      await waitFor(() =>
        expect(createField).toHaveBeenCalledWith("u1", "p1", {
          name: "Big block",
          shapeType: "polygon",
          geoVertices: [{ lat: 1, lng: 1 }, { lat: 2, lng: 1 }, { lat: 2, lng: 2 }],
        })
      );
      // The new field opens on its Map tab, ready for sub-fields.
      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1/fields/1?tab=map"));
    });

    it("creates a map-less field with vertices when drawn without a map", async () => {
      getFields.mockResolvedValueOnce(paged([]));
      createField.mockResolvedValue({ id: 1, name: "Backyard block", plantSpacing: null, parentFieldId: null, area: 100, vertices: [], geoVertices: null });
      getFields.mockResolvedValueOnce(
        paged([{ id: 1, name: "Backyard block", plantSpacing: null, parentFieldId: null, area: 100, totalCapacity: 0 }])
      );

      renderWithProviders(<><FieldsList userId="u1" projectId="p1" /><LocationProbe /></>, LIST);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      userEvent.click(screen.getByRole("button", { name: "Add Field" }));
      userEvent.click(screen.getByRole("button", { name: "Draw without a map" }));
      userEvent.type(screen.getByLabelText("Field name"), "Backyard block");
      userEvent.click(screen.getByRole("button", { name: "drawing-canvas-finish" }));
      userEvent.click(screen.getByRole("button", { name: "Create" }));

      await waitFor(() =>
        expect(createField).toHaveBeenCalledWith("u1", "p1", {
          name: "Backyard block",
          shapeType: "polygon",
          vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }],
        })
      );
      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1/fields/1?tab=map"));
    });

    it("switching boundary mode discards a shape drawn in the other mode", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />, LIST);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      userEvent.click(screen.getByRole("button", { name: "Add Field" }));
      userEvent.click(screen.getByRole("button", { name: "map-drawing-finish" }));
      userEvent.click(screen.getByRole("button", { name: "Draw without a map" }));
      userEvent.type(screen.getByLabelText("Field name"), "Backyard block");
      userEvent.click(screen.getByRole("button", { name: "Create" }));

      expect(await screen.findByText("Draw and close a boundary with at least 3 points")).toBeInTheDocument();
      expect(createField).not.toHaveBeenCalled();
    });
  });
  describe("Season view", () => {
    const board = (overrides = {}) => ({
      items: [
        {
          id: 1, name: "North", projectId: "p1", projectName: "Tomatoes", isContainer: true, status: "planning", attention: [],
          subFields: [
            { id: 2, name: "N-A", projectId: "p1", status: "growing", variety: "Roma", sowingDate: "2026-03-12T00:00:00", harvestDate: "2026-06-10T00:00:00", attention: ["harvest-overdue"], subFields: [] },
          ],
        },
      ],
      totalCount: 1, page: 1, pageSize: 20, totalPages: 1, projectCount: 1,
      attentionCount: 1,
      attention: [{ fieldId: 2, fieldName: "N-A", topFieldId: 1, topFieldName: "North", projectId: "p1", projectName: "Tomatoes", codes: ["harvest-overdue"] }],
      ...overrides,
    });
    const logs = [
      { id: 9, workDate: "2026-06-12T00:00:00", hoursWorked: 2.5, workerName: "Dana Levi", note: "Tied second row", fieldId: 2, fieldName: "N-A", topFieldId: 1, topFieldName: "North", projectId: "p1", projectName: "Tomatoes" },
    ];

    beforeEach(() => {
      getFieldBoard.mockResolvedValue(board());
      getRecentWorkLogs.mockResolvedValue(logs);
    });

    it("is the default: a board of this project's fields with what needs a look and recent work", async () => {
      renderWithProviders(<FieldsList userId="u1" projectId="p1" />, { route: "/app/projects/p1/fields" });

      const list = await screen.findByRole("list", { name: "Season board" });
      expect(getFieldBoard).toHaveBeenCalledWith("u1", { projectId: "p1", page: 1, pageSize: 20 });
      expect(getRecentWorkLogs).toHaveBeenCalledWith("u1", { projectId: "p1", limit: 5 });
      expect(getFields).not.toHaveBeenCalled();
      expect(within(list).getByRole("link", { name: "North" })).toHaveAttribute("href", "/app/projects/p1/fields/1");
      expect(within(list).getByRole("link", { name: "N-A" })).toHaveAttribute("href", "/app/projects/p1/fields/1?tab=data&sub=2");
      expect(within(list).getByText("Growing · 1 sub-field")).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "1 field needs a look" })).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "N-A is past its harvest date" })).toHaveAttribute("href", "/app/projects/p1/fields/1?tab=data&sub=2");
      const work = screen.getByRole("link", { name: /Dana Levi/ });
      expect(work).toHaveAttribute("href", "/app/projects/p1/fields/1?tab=journal&sub=2");
      expect(within(work).getByText("North › N-A · 2.5 h")).toBeInTheDocument();
      expect(within(work).getByText("Tied second row")).toBeInTheDocument();
    });

    it("shows the empty copy when the project has no fields", async () => {
      getFieldBoard.mockResolvedValue(board({ items: [], totalCount: 0, attentionCount: 0, attention: [] }));
      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);

      expect(await screen.findByText("No fields yet. Add one to plan a planting layout.")).toBeInTheDocument();
    });

    it("offers Retry after a failed load and reloads", async () => {
      getFieldBoard.mockRejectedValueOnce(new Error("down"));
      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);

      userEvent.click(await screen.findByRole("button", { name: "Retry" }));

      expect(await screen.findByRole("list", { name: "Season board" })).toBeInTheDocument();
      expect(getFieldBoard).toHaveBeenCalledTimes(2);
    });

    it("switches to the card list and back", async () => {
      getFields.mockResolvedValue(paged([{ id: 1, name: "North", plantSpacing: null, area: 10, totalCapacity: 0, parentFieldId: null }]));
      renderWithProviders(<><FieldsList userId="u1" projectId="p1" /><LocationProbe /></>, { route: "/app/projects/p1/fields?page=2" });
      await screen.findByRole("list", { name: "Season board" });

      userEvent.click(screen.getByRole("button", { name: "List" }));

      await waitFor(() => expect(getFields).toHaveBeenCalledWith("u1", "p1", 1, 12));
      expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1/fields?view=list");
      userEvent.click(screen.getByRole("button", { name: "Season" }));
      await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/projects\/p1\/fields$/));
    });
  });
});
