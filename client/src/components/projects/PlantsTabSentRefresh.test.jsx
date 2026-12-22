import { act, screen, waitFor, within } from "@testing-library/react";
import { buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { counts, foundersLine, latestValue, line, page, plant, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import { ProjectRoutes } from "../../test-utils/renderProjectRoutes.jsx";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { OfflineDataContext, defaultOfflineData } from "../offline/offlineDataContext";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "createLine", "createPlants", "createPopulation", "deleteLine", "deletePopulation", "deleteProjectPlant",
    "getFields", "getPlant", "getPlantCounts", "getPlants", "getProjectOverview", "getProjectTraits", "previewPlacement",
    "renameLine", "setLineStable", "updatePlantParents",
    "getObservations", "createObservations", "updateObservation", "deleteObservation",
  ])
);

// The route helper also imports FieldsPage; its map widgets can't load in Jest.
jest.mock("./FieldsList.jsx", () => () => <div>Fields list</div>);

// VarietiesSection has its own dedicated test coverage - stub it here so
// this file can focus on the Plants tab and tab-switching/routing wiring.
jest.mock("./VarietiesSection.jsx", () => ({ userId, projectId }) => (
  <div>Varieties section for {userId}/{projectId}</div>
));

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const renderOptions = { authValue, route: "/app/projects/p1/lines" };
const projectHeaders = { project_name: "Tomatoes", project_id: "p1" };

const founderPreview = {
  isSelf: false,
  startsNewLine: false,
  forcedNewLine: false,
  allowedLineChoices: [],
  line: { id: 99, name: "Founders" },
  label: "P",
  suggestedTag: "FD-P-001",
  population: { action: "creates", name: "Spring 2026", plantCount: 0 },
};

const traitDefs = [trait(), trait({ id: 2, name: "Fruit colour", type: "category", unit: null, displayOrder: 20 })];
const plantWithValues = (over = {}) =>
  plant({ traits: [latestValue(), latestValue({ traitId: 2, value: null, optionId: 5, optionLabel: "Red" })], ...over });

const load = (lines = [line(), foundersLine()], plants = [plantWithValues()], traits = traitDefs) => {
  api.getProjectTraits.mockResolvedValue(traits);
  api.getProjectOverview.mockResolvedValue({ projectHeaders, lines });
  api.getPlantCounts.mockResolvedValue(counts());
  api.getPlants.mockResolvedValue(page(plants));
  api.getFields.mockResolvedValue({ items: [{ id: 1, name: "North field" }] });
  api.previewPlacement.mockResolvedValue(founderPreview);
};

jest.setTimeout(20000);

// Regression (PR 7e QA): a value saved on the phone and sent later, while the plant sheet is closed (or on
// another plant), left the table showing the old latest value until a reload.
describe("Lines table after a value from the phone reaches the server", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
  });

  it("refetches that plant and shows its new latest value, without the sheet being open", async () => {
    const listeners = new Set();
    const onResult = (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };
    load();
    api.getPlant.mockResolvedValue(plantWithValues({ traits: [latestValue({ value: 101, observationId: 472 }), latestValue({ traitId: 2, value: null, optionId: 5, optionLabel: "Red" })] }));

    renderWithProviders(
      <OfflineDataContext.Provider value={{ ...defaultOfflineData, onResult }}>
        <ProjectRoutes />
      </OfflineDataContext.Provider>,
      renderOptions
    );
    const row = await screen.findByRole("row", { name: /RA-F3-001/ });
    expect(within(row).getByText("88 g")).toBeInTheDocument();

    await act(async () => {
      listeners.forEach((fn) => fn({ action: "sent", id: "c1", plantId: "pl-1", projectId: "p1" }));
    });
    await waitFor(() => expect(api.getPlant).toHaveBeenCalledWith("u1", "p1", "pl-1"));
    await waitFor(() => expect(within(screen.getByRole("row", { name: /RA-F3-001/ })).getByText("101 g")).toBeInTheDocument());
  });

  it("ignores a result for another project or one that was not sent", async () => {
    const listeners = new Set();
    const onResult = (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };
    load();
    renderWithProviders(
      <OfflineDataContext.Provider value={{ ...defaultOfflineData, onResult }}>
        <ProjectRoutes />
      </OfflineDataContext.Provider>,
      renderOptions
    );
    await screen.findByRole("row", { name: /RA-F3-001/ });
    await act(async () => {
      listeners.forEach((fn) => fn({ action: "sent", id: "c1", plantId: "pl-1", projectId: "other" }));
      listeners.forEach((fn) => fn({ action: "attention", id: "c2", plantId: "pl-1", projectId: "p1" }));
    });
    expect(api.getPlant).not.toHaveBeenCalled();
  });
});
