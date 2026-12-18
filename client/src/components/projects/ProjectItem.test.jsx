import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { buildAuthValue } from "../../test-utils/renderWithProviders.jsx";
import { counts, foundersLine, latestValue, line, page, plant, population, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import { renderProjectRoutes } from "../../test-utils/renderProjectRoutes.jsx";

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

// These tests drive whole dialogs and routes; under a full parallel run they can
// pass 5 s on a busy machine, so give them more room (no assertion changes).
jest.setTimeout(20000);

describe("ProjectItem", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
  });

  it("shows a page skeleton while the project is loading", async () => {
    api.getProjectOverview.mockReturnValue(new Promise(() => {}));

    renderProjectRoutes(renderOptions);

    expect(screen.getByRole("status", { name: "Loading project" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("renders the project name, the line, its population and one row per plant", async () => {
    load();

    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("heading", { level: 1, name: "Tomatoes" })).toBeInTheDocument();
    expect(api.getProjectOverview).toHaveBeenCalledWith("u1", "p1");
    expect(await screen.findByRole("heading", { level: 3, name: "Roma-A" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 4, name: "Spring 2026 · North field" })).toBeInTheDocument();
    expect(await screen.findByText("RA-F3-001")).toBeInTheDocument();
    expect(screen.getByText("Roma VF × San Marzano")).toBeInTheDocument();
    expect(screen.getByText("2 plants in 1 line")).toBeInTheDocument();
  });

  it("links the breadcrumb back to the project list", async () => {
    load();

    renderProjectRoutes(renderOptions);
    await screen.findByRole("heading", { level: 1, name: "Tomatoes" });

    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/app/projects");
  });

  it("shows the project's traits as columns with each plant's latest values", async () => {
    load();

    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("columnheader", { name: "Fruit weight" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Fruit colour" })).toBeInTheDocument();
    const row = screen.getByRole("row", { name: /RA-F3-001/ });
    expect(within(row).getByText("88 g")).toBeInTheDocument();
    expect(within(row).getByText("Red")).toBeInTheDocument();
    expect(api.getProjectTraits).toHaveBeenCalledWith("u1", "p1", { includeArchived: false });
    expect(screen.queryByRole("button", { name: /^Edit Fruit/ })).not.toBeInTheDocument();
  });

  it("opens the plant sheet from the tag", async () => {
    load();

    renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "RA-F3-001" }));

    const sheet = await screen.findByRole("dialog", { name: "RA-F3-001" });
    expect(within(sheet).getByRole("heading", { name: "Traits" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: /^Fruit weight/ })).toHaveTextContent("88 g");
    expect(within(sheet).getByText("Roma-A")).toBeInTheDocument();
  });

  describe("recording observations in the plant sheet", () => {
    const second = () => plantWithValues({ plantId: "pl-2", tag: "RA-F3-002", traits: [] });
    const emptyHistory = { items: [], page: 1, pageSize: 10, totalCount: 0 };

    it("refetches the plant after a save, so the table shows the new latest value", async () => {
      load();
      api.getObservations.mockResolvedValue(emptyHistory);
      api.createObservations.mockResolvedValue([{ id: 5, traitId: 1 }]);
      api.getPlant.mockResolvedValue(plantWithValues({ traits: [latestValue({ value: 95, observationId: 5 }), latestValue({ traitId: 2, value: null, optionId: 5, optionLabel: "Red" })] }));

      renderProjectRoutes(renderOptions);
      userEvent.click(await screen.findByRole("button", { name: "RA-F3-001" }));
      const sheet = await screen.findByRole("dialog", { name: "RA-F3-001" });
      userEvent.click(within(sheet).getByRole("button", { name: /^Fruit weight/ }));
      userEvent.click(await within(sheet).findByRole("button", { name: "Add observation" }));
      userEvent.type(await within(sheet).findByLabelText("Value"), "95");
      userEvent.click(within(sheet).getByRole("button", { name: "Save" }));

      await waitFor(() => expect(api.getPlant).toHaveBeenCalledWith("u1", "p1", "pl-1"));
      await waitFor(() => expect(within(screen.getByRole("row", { name: /RA-F3-001/, hidden: true })).getByText("95 g")).toBeInTheDocument());
      expect(within(sheet).getByRole("button", { name: /^Fruit weight/ })).toHaveTextContent("95 g");
      expect(await screen.findByText("Fruit weight saved for RA-F3-001")).toBeInTheDocument();
    });

    it("Save and next plant opens the next plant in table order with the same trait ready", async () => {
      load([line(), foundersLine()], [plantWithValues(), second()]);
      api.getObservations.mockResolvedValue(emptyHistory);
      api.createObservations.mockResolvedValue([{ id: 5, traitId: 1 }]);
      api.getPlant.mockImplementation(async (u, p, id) => (id === "pl-1" ? plantWithValues() : second()));

      renderProjectRoutes(renderOptions);
      userEvent.click(await screen.findByRole("button", { name: "RA-F3-001" }));
      let sheet = await screen.findByRole("dialog", { name: "RA-F3-001" });
      userEvent.click(within(sheet).getByRole("button", { name: /^Fruit weight/ }));
      userEvent.click(await within(sheet).findByRole("button", { name: "Add observation" }));
      userEvent.type(await within(sheet).findByLabelText("Value"), "95");
      userEvent.click(within(sheet).getByRole("button", { name: "Save and next plant" }));

      sheet = await screen.findByRole("dialog", { name: "RA-F3-002" });
      expect(await within(sheet).findByRole("form", { name: "New Fruit weight observation" })).toBeInTheDocument();
      expect(api.createObservations).toHaveBeenCalledWith("u1", "p1", "pl-1", { items: [expect.objectContaining({ traitId: 1, value: 95 })] }, { skipAuthRedirect: true });
      // the last plant has no next one
      userEvent.type(within(sheet).getByLabelText("Value"), "7");
      expect(within(sheet).queryByRole("button", { name: "Save and next plant" })).not.toBeInTheDocument();
      expect(within(sheet).getByRole("button", { name: "Next plant" })).toBeDisabled();
      expect(within(sheet).getByRole("button", { name: "Previous plant" })).toBeEnabled();
    });
  });

  it("hides a trait column from the Columns menu and remembers it for this project on the next visit", async () => {
    load();
    const first = renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "Columns 3 of 3" }));
    userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Fruit colour" }));
    userEvent.keyboard("{Escape}");

    expect(screen.queryByRole("columnheader", { name: "Fruit colour" })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("sb.plantColumns.p1"))).toEqual([2]);
    first.unmount();

    renderProjectRoutes(renderOptions);
    expect(await screen.findByRole("button", { name: "Columns 2 of 3" })).toBeInTheDocument();
    expect(await screen.findByRole("columnheader", { name: "Fruit weight" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Fruit colour" })).not.toBeInTheDocument();
  });

  it("keeps another project's column choice apart and ignores ids of traits that no longer exist", async () => {
    load();
    localStorage.setItem("sb.plantColumns.other", "[1]");
    localStorage.setItem("sb.plantColumns.p1", '["junk", 77]');

    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("button", { name: "Columns 3 of 3" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Fruit weight" })).toBeInTheDocument();
  });

  it("shows a trait created after the columns were saved, without touching the Columns menu", async () => {
    load();
    // the user hid "Fruit colour" earlier; only hidden ids are stored
    localStorage.setItem("sb.plantColumns.p1", JSON.stringify([2]));
    const first = renderProjectRoutes(renderOptions);
    expect(await screen.findByRole("columnheader", { name: "Fruit weight" })).toBeInTheDocument();
    first.unmount();

    // back on the plants tab after creating "Plant vigour": the traits are fetched again
    const vigour = trait({ id: 3, name: "Plant vigour", type: "scale", unit: null, displayOrder: 30, options: [{ id: 31, label: "Weak", position: 1 }] });
    load([line(), foundersLine()], [plantWithValues()], [...traitDefs, vigour]);
    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("columnheader", { name: "Plant vigour" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Fruit colour" })).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Columns 3 of 4" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("sb.plantColumns.p1"))).toEqual([2]);
  });

  it("shows no trait columns and points to the Traits tab when the project has none", async () => {
    load([line(), foundersLine()], [plant()], []);

    renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "Columns 1 of 1" }));

    expect(screen.queryByRole("columnheader", { name: "Fruit weight" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /No traits yet/ })).toHaveAttribute("href", "/app/projects/p1/traits");
  });

  it("opens the Add plant dialog, asks the server for the placement and adds a founder", async () => {
    load();
    api.createPlants.mockResolvedValue({ plants: [plant({ plantId: "pl-9", tag: "FD-P-001", lineId: 99, populationId: 90 })], line: foundersLine({ plantCount: 1, populations: [population({ id: 90, label: "P", plantCount: 1 })] }) });

    renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "Add plant" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Add plant" })).toBeInTheDocument();
    expect(await within(dialog).findByText("Creates population Spring 2026")).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByLabelText(/^Tag/)).toHaveValue("FD-P-001"));
    userEvent.click(within(dialog).getByRole("button", { name: "Add plant" }));

    await waitFor(() => expect(api.createPlants).toHaveBeenCalled());
    expect(api.createPlants.mock.calls[0][2]).toMatchObject({ tag: "FD-P-001", startNewLine: false, count: 1, season: expect.any(String) });
    expect(api.createPlants.mock.calls[0][2].motherPlantId).toBeUndefined();
    expect(await screen.findByText("Added FD-P-001.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("keeps the dialog and shows the failure when saving the plant fails", async () => {
    load();
    api.createPlants.mockRejectedValue({ response: { status: 500, data: { message: "internal detail" } } });

    renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "Add plant" }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByLabelText(/^Tag/)).toHaveValue("FD-P-001"));
    userEvent.click(within(dialog).getByRole("button", { name: "Add plant" }));

    expect(await within(dialog).findByText("Could not save the plant. Nothing was changed.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Tag/)).toHaveValue("FD-P-001");
  });

  it("links to the Score plants session when the project has plants", async () => {
    load([line({ plantCount: 2 }), foundersLine()]);

    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("link", { name: "Score plants" })).toHaveAttribute("href", "/app/projects/p1/score");
  });

  describe("Rank & select", () => {
    const Where = () => <div data-testid="where">{useLocation().pathname}</div>;

    it("goes straight to the Select page when one population has plants", async () => {
      load([line({ plantCount: 2 }), foundersLine()]);
      renderProjectRoutes(renderOptions, <Where />);

      userEvent.click(await screen.findByRole("button", { name: "Rank & select" }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/p1/populations/10/select"));
    });

    it("opens a menu of populations with plants when there are several", async () => {
      const second = population({ id: 11, name: "Autumn 2026", plantCount: 3 });
      const empty = population({ id: 12, name: "Winter 2026", plantCount: 0 });
      load([line({ plantCount: 5, populations: [population(), second, empty] }), foundersLine()]);
      renderProjectRoutes(renderOptions, <Where />);

      userEvent.click(await screen.findByRole("button", { name: "Rank & select" }));
      const menu = await screen.findByRole("menu", { name: "Pick a population" });
      expect(within(menu).getByRole("menuitem", { name: "Spring 2026 · North field · 2 plants" })).toBeInTheDocument();
      expect(within(menu).queryByText(/Winter 2026/)).not.toBeInTheDocument();
      userEvent.click(within(menu).getByRole("menuitem", { name: "Autumn 2026 · 3 plants" }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/p1/populations/11/select"));
    });

    it("is disabled with a hint when the project has no plants", async () => {
      load([foundersLine()], []);
      api.getPlantCounts.mockResolvedValue(counts({ total: 0, lines: [], populations: [] }));
      renderProjectRoutes(renderOptions);

      const button = await screen.findByRole("button", { name: "Rank & select" });
      expect(button).toBeDisabled();
      expect(screen.queryByText("soon")).not.toBeInTheDocument();
    });

    it("has a Select button on each population row that opens its Select page", async () => {
      load([line({ plantCount: 2 }), foundersLine()]);
      renderProjectRoutes(renderOptions, <Where />);

      userEvent.click(await screen.findByRole("button", { name: "Select plants in Spring 2026 · North field" }));
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/p1/populations/10/select"));
    });
  });

  it("opens Cross plants with Mother and Father fields", async () => {
    load([line({ plantCount: 2 }), foundersLine()]);

    renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "Cross plants" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Cross plants" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Mother")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Father")).toBeInTheDocument();
  });

  it("shows the empty state with both first actions and a disabled Cross plants", async () => {
    load([foundersLine()], []);
    api.getPlantCounts.mockResolvedValue(counts({ total: 0, lines: [], populations: [] }));

    renderProjectRoutes(renderOptions);

    expect(await screen.findByRole("heading", { name: "No lines yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create first line" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add founder plants" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cross plants" })).toBeDisabled();
    expect(screen.queryByLabelText("Search by tag")).not.toBeInTheDocument();
    expect(screen.getByText("No plants yet")).toBeInTheDocument();
  });

  it.each([[403], [404]])("shows the no-access message for a %i without echoing the body", async (status) => {
    const spies = ["log", "warn", "error"].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    api.getProjectOverview.mockRejectedValue({ response: { status, data: { message: "secret server detail" } } });

    renderProjectRoutes(renderOptions);

    expect(await screen.findByText("You do not have access to this project.")).toBeInTheDocument();
    expect(screen.queryByText(/secret server detail/)).not.toBeInTheDocument();
    spies.forEach((spy) => {
      expect(JSON.stringify(spy.mock.calls)).not.toContain("secret server detail");
      spy.mockRestore();
    });
  });

  it("shows a retry when loading fails, and loads again", async () => {
    load();
    api.getProjectOverview.mockRejectedValueOnce(new Error("offline"));

    renderProjectRoutes(renderOptions);
    expect(await screen.findByText("Could not load this project. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { level: 1, name: "Tomatoes" })).toBeInTheDocument();
  });

  it("links its section tabs to the section routes, with the Lines & populations tab selected", async () => {
    load();

    renderProjectRoutes(renderOptions);
    await screen.findByRole("heading", { level: 1, name: "Tomatoes" });

    expect(screen.getByRole("tab", { name: "Lines & populations", selected: true })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.getByRole("tab", { name: "Fields" })).toHaveAttribute("href", "/app/projects/p1/fields");
    expect(screen.getByRole("tab", { name: "Varieties" })).toHaveAttribute("href", "/app/projects/p1/varieties");
  });

  it("shows the Varieties section, with its tab selected, when the route says so", async () => {
    load();

    renderProjectRoutes({ ...renderOptions, route: "/app/projects/p1/varieties" });

    expect(await screen.findByText("Varieties section for u1/p1")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Varieties", selected: true })).toBeInTheDocument();
  });
});

describe("ProjectItem security (client)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    localStorage.clear();
  });

  it("ClientDoesNotRenderHtml: tags, line names, origins and traits render as text", async () => {
    const evilTag = "<img src=x onerror=alert(1)>";
    const evilLine = "<script>alert(2)</script>";
    const evilTrait = "<b onmouseover=alert(3)>Red</b>";
    load(
      [line({ name: evilLine, originNote: "<i>origin</i>", origin: { kind: "manual", parents: [] } }), foundersLine()],
      [plant({ tag: evilTag, mother: null, father: null, traits: [latestValue({ traitId: 3, value: evilTrait })] })],
      [trait({ id: 3, name: "Note", type: "text", unit: null })]
    );

    const { container } = renderProjectRoutes(renderOptions);

    expect(await screen.findByText(evilTag)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: evilLine })).toBeInTheDocument();
    expect(screen.getByText("<i>origin</i>")).toBeInTheDocument();
    expect(screen.getByTitle(evilTrait)).toHaveTextContent("<b onmouseover=alert(3)>");
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("i")).toBeNull();
  });

  it.each([["?line=abc"], ["?line=1;drop"], ["?line=-3"], ["?latest=2"], ["?latest=true"]])(
    "ignores the bad URL parameter %s and does not send it to the server",
    async (query) => {
      load();

      renderProjectRoutes({ ...renderOptions, route: `/app/projects/p1/lines${query}` });
      await screen.findByRole("heading", { level: 1, name: "Tomatoes" });

      await waitFor(() => expect(api.getPlantCounts).toHaveBeenCalled());
      const params = api.getPlantCounts.mock.calls[0][2];
      expect(params.lineId ?? null).toBeNull();
      expect(params.latestOnly).toBeUndefined();
      expect(screen.getByRole("heading", { level: 3, name: "Roma-A" })).toBeInTheDocument();
    }
  );

  it("passes a valid ?line=1&latest=1 to the server as parameters, not in a path", async () => {
    load();

    renderProjectRoutes({ ...renderOptions, route: "/app/projects/p1/lines?line=1&latest=1" });
    await screen.findByRole("heading", { level: 1, name: "Tomatoes" });

    await waitFor(() => expect(api.getPlantCounts).toHaveBeenCalledWith("u1", "p1", expect.objectContaining({ lineId: 1, latestOnly: true })));
  });

  it("shows a server message as text and logs no response body when recording a value fails", async () => {
    const spies = ["log", "warn", "error"].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    load();
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
    api.createObservations.mockRejectedValue({ response: { status: 400, data: { message: "Fruit weight is out of range.<b>x</b>", field: "items[0].value", code: "out_of_range" } } });

    const { container } = renderProjectRoutes(renderOptions);
    userEvent.click(await screen.findByRole("button", { name: "RA-F3-001" }));
    const sheet = await screen.findByRole("dialog", { name: "RA-F3-001" });
    userEvent.click(within(sheet).getByRole("button", { name: /^Fruit weight/ }));
    userEvent.click(await within(sheet).findByRole("button", { name: "Add observation" }));
    userEvent.type(await within(sheet).findByLabelText("Value"), "7");
    userEvent.click(within(sheet).getByRole("button", { name: "Save" }));

    expect(await screen.findByText(/Fruit weight is out of range/)).toBeInTheDocument();
    expect(container.querySelector("b")).toBeNull();
    spies.forEach((spy) => {
      expect(JSON.stringify(spy.mock.calls)).not.toContain("out of range");
      spy.mockRestore();
    });
  });

  describe("?add=1 from the breeder home", () => {
    const Where = () => <div data-testid="where">{useLocation().search}</div>;
    const renderAt = (search) =>
      renderProjectRoutes({ ...renderOptions, route: `/app/projects/p1/lines${search}` }, <Where />);

    it("opens the Add plant dialog once and removes only the add parameter", async () => {
      load();
      renderAt("?add=1&line=1&latest=1");

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByRole("heading", { name: "Add plant" })).toBeInTheDocument();
      await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("?line=1&latest=1"));

      userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      // changing a filter must not open it again
      await new Promise((r) => setTimeout(r, 50));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("does not open the dialog without the parameter", async () => {
      load();
      renderAt("?line=1");
      await screen.findByRole("heading", { level: 1, name: "Tomatoes" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
