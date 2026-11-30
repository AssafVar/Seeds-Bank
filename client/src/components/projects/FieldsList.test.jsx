import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { getFields, createField } from "../../services/serverCalls";
import FieldsList from "./FieldsList.jsx";

jest.mock("../../services/serverCalls", () => ({
  getFields: jest.fn(),
  createField: jest.fn(),
}));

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

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />);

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

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />);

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

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />);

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

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />);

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

    renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
    await screen.findByText("Field A");

    expect(screen.getByRole("button", { name: "Go to page 2" })).toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Go to page 2" }));

    await waitFor(() => expect(getFields).toHaveBeenLastCalledWith("u1", "p1", 2, 12));
  });

  describe("Add Field", () => {
    it("shows only one Add Field button", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
      await screen.findByText("No fields yet. Add one to plan a planting layout.");

      expect(screen.getAllByRole("button", { name: "Add Field" })).toHaveLength(1);
    });

    it("defaults to positioning on a map and switches to drawing without a map", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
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

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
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

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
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
      expect(await screen.findByText("Big block")).toBeInTheDocument();
    });

    it("creates a map-less field with vertices when drawn without a map", async () => {
      getFields.mockResolvedValueOnce(paged([]));
      createField.mockResolvedValue({ id: 1, name: "Backyard block", plantSpacing: null, parentFieldId: null, area: 100, vertices: [], geoVertices: null });
      getFields.mockResolvedValueOnce(
        paged([{ id: 1, name: "Backyard block", plantSpacing: null, parentFieldId: null, area: 100, totalCapacity: 0 }])
      );

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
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
      expect(await screen.findByText("Backyard block")).toBeInTheDocument();
    });

    it("switching boundary mode discards a shape drawn in the other mode", async () => {
      getFields.mockResolvedValue(paged([]));

      renderWithProviders(<FieldsList userId="u1" projectId="p1" />);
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
});
