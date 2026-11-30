import React from "react";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { createField, deleteField, getFieldWorkLogs, getVegetableVarieties, getWorkers, updateFieldGeometry, updateFieldProperties } from "../../services/serverCalls.js";
import { containerField, makePage, subA } from "../../test-utils/fieldFixtures";
import FieldMapTab from "./FieldMapTab.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "createField", "deleteField", "updateFieldGeometry", "updateFieldProperties",
    "getFieldWorkLogs", "getWorkers", "getVegetableVarieties", "deleteFieldWorkLog", "createFieldWorkLog",
  ])
);
// Leaflet cannot lay out in Jest; the editor gets a stand-in that exposes its props.
let mapProps;
jest.mock("../projects/ManageSubFieldsMap.jsx", () => (props) => {
  mapProps = props;
  return <div>map-editor close={String(Boolean(props.onClose))}</div>;
});

const canvasField = { ...containerField, geoVertices: null };
const handlers = () => ({ replaceField: jest.fn(), addSubField: jest.fn(), removeSubField: jest.fn() });
const setup = (field, extra = {}) => {
  const h = handlers();
  renderWithProviders(<FieldMapTab userId="u1" projectId="5" field={field} subFields={[subA]} {...h} {...extra} />);
  return h;
};

beforeEach(() => {
  jest.resetAllMocks();
  getWorkers.mockResolvedValue([]);
  getVegetableVarieties.mockResolvedValue([]);
  getFieldWorkLogs.mockResolvedValue(makePage([]));
});

describe("FieldMapTab", () => {
  it("shows the map editor inline, without a Close button", () => {
    setup(containerField);
    expect(screen.getByText("map-editor close=false")).toBeInTheDocument();
  });

  it("shows the canvas editor for a field drawn without a map, with no Close button", () => {
    setup(canvasField);
    expect(screen.queryByText(/map-editor/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add Sub-Field" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
  });

  it("saves a new sub-field, geometry and properties for the signed-in user and patches the page", async () => {
    const h = setup(containerField);
    createField.mockResolvedValue({ id: 99, name: "C" });
    updateFieldGeometry.mockResolvedValue({ id: 91, name: "A" });
    updateFieldProperties.mockResolvedValue({ id: 91, name: "A2" });
    await mapProps.onCreate({ name: "C" });
    expect(createField).toHaveBeenCalledWith("u1", "5", { name: "C" });
    expect(h.addSubField).toHaveBeenCalledWith({ id: 99, name: "C" });
    await mapProps.onUpdateGeometry(91, { geoVertices: [] });
    expect(updateFieldGeometry).toHaveBeenCalledWith("u1", "5", 91, { geoVertices: [] });
    await mapProps.onUpdateProperties(91, { name: "A2" });
    expect(h.replaceField).toHaveBeenLastCalledWith({ id: 91, name: "A2" });
  });

  it("does not patch the page when the server refuses, and reports a delete", async () => {
    const h = setup(containerField);
    updateFieldProperties.mockResolvedValue(undefined);
    expect(await mapProps.onUpdateProperties(91, {})).toBeUndefined();
    expect(h.replaceField).not.toHaveBeenCalled();
    deleteField.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await mapProps.onDelete(91)).toBe(false);
    expect(h.removeSubField).not.toHaveBeenCalled();
    expect(await mapProps.onDelete(91)).toBe(true);
    expect(h.removeSubField).toHaveBeenCalledWith(91);
  });

  it("renders the scoped Work log for the selected sub-field", async () => {
    setup(containerField);
    renderWithProviders(<div>{mapProps.renderWorkLog(91)}</div>);
    await waitFor(() => expect(getFieldWorkLogs).toHaveBeenCalledWith("u1", "5", 91, { includeSubFields: false, page: 1, pageSize: 20 }));
    expect(await screen.findByText("No work logged yet")).toBeInTheDocument();
  });

  it("points a standalone planted field to Season & data instead of an editor", () => {
    setup({ ...containerField, plantSpacing: 0.3 });
    expect(screen.getByText(/Season & data tab/)).toBeInTheDocument();
    expect(screen.queryByText(/map-editor/)).not.toBeInTheDocument();
  });
});
