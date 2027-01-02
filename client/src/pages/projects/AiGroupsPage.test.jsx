import React from "react";
import { configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { httpError } from "../../test-utils/aiFixtures";
import * as api from "../../services/serverCalls";
import AiGroupsPage from "./AiGroupsPage";

jest.mock("../../services/serverCalls", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getPopulationGroups", "getGroupPlants", "bulkDecisions", "getPlant", "getProjectOverview", "getProjectTraits", "getAiStatus"])
);
jest.mock("../../components/photos/PhotoThumb.jsx", () => ({ __esModule: true, default: ({ photoId, alt }) => <img alt={alt} data-photo={photoId} /> }));
// The sheet has its own tests; here only what the page gives it matters.
jest.mock("../../components/projects/PlantDetailDialog.jsx", () => ({
  __esModule: true,
  default: ({ plant, hasPrev, hasNext, onNavigate, onClose, onDelete }) => (
    <div role="dialog" aria-label={plant.tag}>
      <button onClick={() => onNavigate(1)} disabled={!hasNext}>Next plant</button>
      <button disabled={!hasPrev}>Previous plant</button>
      <button onClick={onClose}>Close</button>
      {onDelete && <button>Delete plant</button>}
    </div>
  ),
}));

jest.setTimeout(30000);
configure({ asyncUtilTimeout: 5000 });

const OVERVIEW = { projectHeaders: { project_name: "Tomato 2026" }, lines: [{ id: 1, name: "TX-12", populations: [{ id: 7, name: "F2", plantCount: 12 }] }] };
const counts = (over = {}) => ({ keep: 0, maybe: 0, discard: 0, undecided: 0, ...over });
const trait = (id, name, type, selected, lessReliable = false) => ({ id, name, type, selected, lessReliable, options: [] });
const group = (key, label, plantCount, over = {}) => ({ key, values: [{ traitId: 4, value: 1, label }], isOther: false, plantCount, confirmedCount: 0, previewPhotoIds: ["ph-1"], decisionCounts: counts(), ...over });
const groupsData = (over = {}) => ({
  populationId: 7,
  traits: [trait(4, "Fruit colour", "category", true), trait(6, "Leaf damage", "scale", false, true)],
  traitIds: [4],
  groups: [group("4:1", "Purple", 7, { confirmedCount: 2, decisionCounts: counts({ keep: 3 }) }), group("4:2", "Red", 3)],
  truncated: false,
  unsure: { key: "unsure", plantCount: 2, previewPhotoIds: [], decisionCounts: counts(), missingByTrait: [{ traitId: 4, plantCount: 2 }] },
  totalPlants: 12,
  withPhotos: 10,
  scoring: null,
  ...over,
});
const member = (n, over = {}) => ({ plantId: `pl-${n}`, tag: `F2-00${n}`, thumbPhotoId: n === 2 ? null : `ph-${n}`, decision: null, values: [{ traitId: 4, value: 1, label: "Purple", confirmed: false }], ...over });
const page = (items, totalCount = items.length) => ({ items, page: 1, pageSize: 25, totalCount });
const MEMBERS = [member(1), member(2, { decision: "maybe" }), member(3, { values: [{ traitId: 4, value: 1, label: "Purple", confirmed: true }] })];

const mount = ({ search = "", data = groupsData(), width = 1280, before } = {}) => {
  setViewport(width);
  api.getProjectOverview.mockResolvedValue(OVERVIEW);
  api.getProjectTraits.mockResolvedValue([]);
  api.getPopulationGroups.mockResolvedValue(data);
  api.getGroupPlants.mockResolvedValue(page(MEMBERS));
  api.bulkDecisions.mockResolvedValue({ saved: 2 });
  api.getPlant.mockImplementation(async (u, p, id) => ({ plantId: id, tag: `tag ${id}` }));
  before?.();
  return renderWithProviders(<AiGroupsPage />, {
    route: `/app/projects/p1/populations/7/groups${search}`,
    routePath: "/app/projects/:projectId/populations/:populationId/groups",
    authValue: buildAuthValue({ activeUser: { userId: "u1" } }),
  });
};
const card = (name) => screen.findByRole("button", { name });
const tick = async (tag) => userEvent.click(await screen.findByRole("checkbox", { name: `Select plant ${tag}` }));

afterEach(() => jest.resetAllMocks());

describe("Groups: cards", () => {
  it("shows the summary, each group with its decisions, the unsure plants, and says what the values are worth", async () => {
    mount();
    expect(await screen.findByRole("heading", { name: "10 plants in 2 groups, 2 unsure" })).toBeInTheDocument();
    expect(await card(/^Purple\s*7 plants.*2 of 7 confirmed by you.*3 keep/)).toBeInTheDocument();
    expect(await card(/^Red\s*3 plants.*No decisions yet/)).toBeInTheDocument();
    expect(await card(/^Unsure\s*2 plants.*No value yet for: Fruit colour \(2\)/)).toBeInTheDocument();
    expect(screen.getByText(/ranking uses confirmed values only/)).toBeInTheDocument();
    expect(screen.queryByText(/Accept all/i)).not.toBeInTheDocument();
    expect(api.getPopulationGroups).toHaveBeenCalledWith("u1", "p1", 7, null);
  });

  it("turning a trait on groups again by both, and the last trait cannot be turned off", async () => {
    mount();
    userEvent.click(await screen.findByRole("button", { name: /^Fruit colour/ }));
    expect(screen.getByText("Keep at least one trait to group by.")).toBeInTheDocument();
    expect(api.getPopulationGroups).toHaveBeenCalledTimes(1);
    const leaf = screen.getByRole("button", { name: /Leaf damage.*less reliable/ });
    expect(leaf).toHaveAttribute("aria-pressed", "false");
    userEvent.click(leaf);
    await waitFor(() => expect(api.getPopulationGroups).toHaveBeenLastCalledWith("u1", "p1", 7, ["4", "6"]));
    expect(screen.getByRole("button", { name: /Leaf damage/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows 8 groups, then more on request", async () => {
    mount({ data: groupsData({ groups: Array.from({ length: 10 }, (_, i) => group(`4:${i + 1}`, `Colour ${i + 1}`, 1)) }) });
    await card(/^Colour 8/);
    expect(screen.queryByRole("button", { name: /^Colour 9/ })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Show 2 more groups (2 left)" }));
    expect(await card(/^Colour 10/)).toBeInTheDocument();
  });

  it("while the AI still scores it says how many are left, and Refresh reads again", async () => {
    mount({ data: groupsData({ scoring: { status: "running", total: 12, done: 7, stillScoring: 5 } }) });
    expect(await screen.findByText(/still scoring: 5 plants to go/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(api.getPopulationGroups).toHaveBeenCalledTimes(2));
  });

  it("no AI traits yet: points to the AI page", async () => {
    mount({ data: groupsData({ traits: [], traitIds: [], groups: [] }) });
    expect(await screen.findByText(/There are no groups yet/)).toBeInTheDocument();
    screen.getAllByRole("link", { name: "Group with AI" }).forEach((l) => expect(l).toHaveAttribute("href", "/app/projects/p1/populations/7/ai"));
  });

  it("only less reliable traits: asks for a trait instead of calling every plant unsure", async () => {
    mount({ data: groupsData({ traits: [trait(6, "Leaf damage", "scale", false, true)], traitIds: [], groups: [] }) });
    expect(await screen.findByRole("heading", { name: "Pick a trait to group by" })).toBeInTheDocument();
    expect(screen.queryByText("Unsure")).not.toBeInTheDocument();
  });

  it("a failed load can be tried again and never shows the server’s words", async () => {
    mount({ before: () => api.getPopulationGroups.mockRejectedValueOnce(httpError(500, { message: "raw" })) });
    userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await card(/^Purple/)).toBeInTheDocument();
    expect(screen.queryByText("raw")).not.toBeInTheDocument();
  });

  it("a trait in the URL that can no longer be used offers the usual groups", async () => {
    mount({ search: "?traits=9", before: () => api.getPopulationGroups.mockRejectedValueOnce(httpError(404, { code: "trait_not_found" })) });
    userEvent.click(await screen.findByRole("button", { name: "Show the groups" }));
    expect(await card(/^Purple/)).toBeInTheDocument();
    expect(api.getPopulationGroups).toHaveBeenLastCalledWith("u1", "p1", 7, null);
  });

  it("a population that is not theirs is not found", async () => {
    mount({ before: () => api.getPopulationGroups.mockRejectedValue(httpError(404, "")) });
    await waitFor(() => expect(api.getPopulationGroups).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Groups" })).not.toBeInTheDocument());
  });
});

describe("Groups: inside a group", () => {
  const open = async () => userEvent.click(await card(/^Purple/));

  it("opens the plants, moves focus to the heading, and All groups goes back to the card", async () => {
    mount();
    await open();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Purple" })).toHaveFocus());
    expect(await screen.findByRole("button", { name: "Open plant F2-001" })).toBeInTheDocument();
    expect(api.getGroupPlants).toHaveBeenCalledWith("u1", "p1", 7, { traitIds: [4], key: "4:1", page: 1, pageSize: 25 });
    expect(screen.getAllByText("AI, not confirmed")).toHaveLength(2);
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByText("No photo")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "All groups" }));
    await waitFor(async () => expect(await card(/^Purple/)).toHaveFocus());
  });

  it("marks only the ticked plants, refreshes the counts, and Undo gives back what each had", async () => {
    mount({ width: 390 });
    await open();
    await tick("F2-001");
    await tick("F2-002");
    const bar = screen.getByRole("region", { name: "Bulk actions" });
    expect(within(bar).getByText("2 selected")).toBeInTheDocument();
    userEvent.click(within(bar).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledWith("u1", "p1", 7, { items: [{ plantId: "pl-1", decision: "keep" }, { plantId: "pl-2", decision: "keep" }] }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Bulk actions" })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Select all 3" })).toHaveFocus());
    expect(api.getPopulationGroups).toHaveBeenCalledTimes(2);
    userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenLastCalledWith("u1", "p1", 7, { items: [{ plantId: "pl-1", decision: null }, { plantId: "pl-2", decision: "maybe" }] }));
    await waitFor(() => expect(api.getPopulationGroups).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(api.getGroupPlants).toHaveBeenCalledTimes(3));
  });

  it("a failed save keeps the ticks and can be tried again", async () => {
    mount();
    await open();
    await tick("F2-003");
    api.bulkDecisions.mockRejectedValueOnce(httpError(500, {}));
    userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText(/Nothing was changed/)).toBeInTheDocument();
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledTimes(2));
    expect(api.bulkDecisions).toHaveBeenLastCalledWith("u1", "p1", 7, { items: [{ plantId: "pl-3", decision: "discard" }] });
  });

  it("with more plants than are shown, the button only ticks what is on screen", async () => {
    mount();
    api.getGroupPlants.mockResolvedValue(page(MEMBERS, 30));
    await open();
    userEvent.click(await screen.findByRole("button", { name: "Select the 3 shown" }));
    expect(screen.getByText("3 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show more plants (27 left)" })).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(api.bulkDecisions.mock.calls[0][3].items).toHaveLength(3));
  });

  it("opens a plant to see why, steps to the next one, and reads the groups again on close", async () => {
    mount();
    await open();
    userEvent.click(await screen.findByRole("button", { name: "Open plant F2-001" }));
    expect(await screen.findByRole("dialog", { name: "tag pl-1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete plant" })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Next plant" }));
    expect(await screen.findByRole("dialog", { name: "tag pl-2" })).toBeInTheDocument();
    expect(api.getGroupPlants).toHaveBeenCalledTimes(1);
    userEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(api.getGroupPlants).toHaveBeenCalledTimes(2));
    expect(api.getPopulationGroups).toHaveBeenCalledTimes(2);
  });

  it("opens straight from the URL, and says so when the group is gone", async () => {
    mount({ search: "?traits=4&group=4:9" });
    expect(await screen.findByRole("heading", { name: "This group is gone" })).toBeInTheDocument();
    expect(api.getGroupPlants).not.toHaveBeenCalled();
  });
});

describe("Groups: table", () => {
  it("desktop: a column name groups by that trait, and a group opens its plants under the row", async () => {
    mount();
    userEvent.click(await screen.findByRole("button", { name: "Table" }));
    const table = await screen.findByRole("table", { name: "Groups" });
    expect(within(table).getByRole("row", { name: /Group 1.*Purple.*7 plants/ })).toBeInTheDocument();
    userEvent.click(within(table).getByRole("button", { name: "Group 1" }));
    expect(within(table).getByRole("button", { name: "Group 1" })).toHaveAttribute("aria-expanded", "true");
    await tick("F2-001");
    expect(screen.getByRole("region", { name: "Bulk actions" })).toBeInTheDocument();
    userEvent.click(within(table).getByRole("button", { name: "Group by Leaf damage, less reliable" }));
    await waitFor(() => expect(api.getPopulationGroups).toHaveBeenLastCalledWith("u1", "p1", 7, ["4", "6"]));
    expect(screen.queryByRole("region", { name: "Bulk actions" })).not.toBeInTheDocument();
  });

  it("a phone always gets the cards, also from a table link", async () => {
    mount({ width: 390, search: "?view=table" });
    expect(await card(/^Purple/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Table" })).not.toBeInTheDocument();
  });
});
