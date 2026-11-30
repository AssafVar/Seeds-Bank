import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { foundersLine, line, plant, population } from "../../test-utils/pedigreeFixtures.js";
import PlantsGroupedTable from "./PlantsGroupedTable.jsx";

jest.mock("../../services/serverCalls.js", () => require("../../test-utils/serverCallsMock").mockServerCalls([]));

const baseProps = (over = {}) => ({
  lines: [],
  counts: { total: 0, byLine: {}, byPopulation: {} },
  searching: false,
  expandedLineIds: new Set(),
  expandedPopulationIds: new Set(),
  plantsByPopulation: {},
  pageSize: 25,
  onToggleLine: jest.fn(),
  onTogglePopulation: jest.fn(),
  onGoToPage: jest.fn(),
  onPageSize: jest.fn(),
  onAction: jest.fn(),
  onSaveTrait: jest.fn(),
  ...over,
});

const open = (lines, plants = {}) =>
  baseProps({
    lines,
    expandedLineIds: new Set(lines.map((l) => l.id)),
    expandedPopulationIds: new Set(lines.flatMap((l) => l.populations.map((p) => p.id))),
    plantsByPopulation: plants,
  });

describe("PlantsGroupedTable", () => {
  it.each([
    [{ stabilityState: "stable", isStable: true }, "Stable"],
    [{ stabilityState: "looksStable", looksStable: true }, "Looks stable"],
    [{ stabilityState: "segregating" }, "Segregating"],
  ])("shows the %j status chip with text", (state, text) => {
    renderWithProviders(<PlantsGroupedTable {...baseProps({ lines: [line(state)] })} />);

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("shows no status chip when the line has too few generations", () => {
    renderWithProviders(<PlantsGroupedTable {...baseProps({ lines: [line({ stabilityState: "none" })] })} />);

    ["Stable", "Looks stable", "Segregating"].forEach((t) => expect(screen.queryByText(t)).not.toBeInTheDocument());
  });

  it("renders line, population and plant rows with headings and a Parent removed chip", () => {
    const orphan = plant({ plantId: "o", tag: "RA-F3-009", mother: { plantId: null, tag: "GONE", removed: true } });
    const ok = plant({ plantId: "k", tag: "RA-F3-001" });
    renderWithProviders(<PlantsGroupedTable {...open([line(), foundersLine()], { 10: { items: [ok, orphan], page: 1, totalCount: 2, status: "ready" } })} />);

    expect(screen.getByRole("heading", { level: 3, name: "Roma-A" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 4, name: "Spring 2026 · North field" })).toBeInTheDocument();
    expect(screen.getByRole("rowheader", { name: /RA-F3-001/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Parent removed, edit parents" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mother RA-F2-004, opens plant" })).toBeInTheDocument();
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Roma-A", "Founders"]);
  });

  it("does not show the generation caption on the Founders population", () => {
    const founders = foundersLine({ plantCount: 2, populations: [population({ id: 90, label: "P", plantCount: 2 })] });
    renderWithProviders(<PlantsGroupedTable {...open([founders])} />);

    expect(screen.queryByText("Generation worked out from the parents")).not.toBeInTheDocument();
  });

  it("points the chevrons at the content they open (aria-controls)", () => {
    renderWithProviders(<PlantsGroupedTable {...open([line()])} />);

    const id = screen.getByRole("button", { name: /^Collapse Roma-A/ }).getAttribute("aria-controls");
    expect(id).toBe("line-1-body");
    expect(document.getElementById(id)).not.toBeNull();
  });

  it("gives the generation chip its own space so the tag is not squeezed", () => {
    renderWithProviders(<PlantsGroupedTable {...open([line()], { 10: { items: [plant({ tag: "RA-F3-0001234" })], page: 1, totalCount: 1, status: "ready" } })} />);

    expect(screen.getByText("RA-F3-0001234")).toHaveAttribute("title", "RA-F3-0001234");
  });

  it("shows the generation caption for a normal line", () => {
    renderWithProviders(<PlantsGroupedTable {...open([line()])} />);

    expect(screen.getByText("Generation worked out from the parents")).toBeInTheDocument();
  });

  it("gives the chevron aria-expanded and labels the kebab with the plant tag", () => {
    const props = open([line()], { 10: { items: [plant()], page: 1, totalCount: 1, status: "ready" } });
    renderWithProviders(<PlantsGroupedTable {...props} />);

    expect(screen.getByRole("button", { name: /^Collapse Roma-A/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Plant actions for RA-F3-001" })).toBeInTheDocument();
  });

  it("shows 'No plants yet', and Delete empty population, for a population with 0 plants", () => {
    const empty = population({ id: 11, plantCount: 0, label: null, name: "Autumn 2026" });
    const props = open([line({ plantCount: 0, populations: [empty] })], { 11: { items: [], page: 1, totalCount: 0, status: "ready" } });
    renderWithProviders(<PlantsGroupedTable {...props} />);

    expect(screen.getByText("No plants yet.")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Population actions for Autumn 2026" }));
    userEvent.click(screen.getByRole("menuitem", { name: "Delete empty population" }));
    expect(props.onAction).toHaveBeenCalledWith(expect.objectContaining({ type: "delete-population" }));
  });

  it("offers Add plant to this line on an empty line and no Continue item for Founders", () => {
    const props = baseProps({ lines: [line({ plantCount: 0, populations: [] }), foundersLine()] });
    renderWithProviders(<PlantsGroupedTable {...props} />);

    expect(screen.getByRole("button", { name: "Add plant to this line" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Line actions for Founders" })).not.toBeInTheDocument();
  });

  it("limits populations to 5 with a 'Show k older populations' button", () => {
    const pops = Array.from({ length: 7 }, (_, i) => population({ id: 100 + i, name: `Pop ${i}`, plantCount: 1 }));
    renderWithProviders(<PlantsGroupedTable {...open([line({ populations: pops })])} />);

    expect(screen.getAllByRole("heading", { level: 4 })).toHaveLength(5);
    userEvent.click(screen.getByRole("button", { name: "Show 2 older populations" }));
    expect(screen.getAllByRole("heading", { level: 4 })).toHaveLength(7);
  });

  it("pages a big population with TablePagination", () => {
    const props = open([line({ plantCount: 60, populations: [population({ plantCount: 60 })] })], {
      10: { items: [plant()], page: 1, totalCount: 60, status: "ready" },
    });
    renderWithProviders(<PlantsGroupedTable {...props} />);

    userEvent.click(screen.getByRole("button", { name: /next page/i }));

    expect(props.onGoToPage).toHaveBeenCalledWith(10, 2);
  });

  it("shows a retry for a population that failed to load", () => {
    const props = open([line()], { 10: { items: [], page: 1, totalCount: 0, status: "error" } });
    renderWithProviders(<PlantsGroupedTable {...props} />);

    userEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }));

    expect(props.onGoToPage).toHaveBeenCalledWith(10, 1);
  });

  it("makes the tag a button that opens the plant", () => {
    const props = open([line()], { 10: { items: [plant()], page: 1, totalCount: 1, status: "ready" } });
    renderWithProviders(<PlantsGroupedTable {...props} />);

    userEvent.click(screen.getByRole("button", { name: "RA-F3-001" }));

    expect(props.onAction).toHaveBeenCalledWith({ type: "open-plant", plant: expect.objectContaining({ tag: "RA-F3-001" }) });
  });

  it("keeps the tag column sticky with an opaque background, in the header and in rows", () => {
    renderWithProviders(<PlantsGroupedTable {...open([line()], { 10: { items: [plant()], page: 1, totalCount: 1, status: "ready" } })} />);

    const rowTag = screen.getByRole("rowheader", { name: /RA-F3-001/ });
    const headTag = screen.getByRole("columnheader", { name: "Tag" });
    [rowTag, headTag].forEach((cell) => {
      const style = window.getComputedStyle(cell);
      expect(style.position).toBe("sticky");
      expect(style.left).toBe("0px");
      expect(style.backgroundColor).not.toBe("");
      expect(style.backgroundColor).not.toBe("transparent");
    });
  });

  it("shows only the chosen trait columns and sizes the group rows to match", () => {
    const props = open([line()], { 10: { items: [plant()], page: 1, totalCount: 1, status: "ready" } });
    renderWithProviders(<PlantsGroupedTable {...props} traitKeys={["fruitColor", "seedWeight"]} />);

    expect(screen.getByRole("columnheader", { name: "Fruit color" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Seed wt (mg)" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Fruit wt (g)" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit Seed color of RA-F3-001" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Fruit color of RA-F3-001" })).toBeInTheDocument();
    expect(document.querySelector("td[colspan]")).toHaveAttribute("colspan", "6");
  });
});
