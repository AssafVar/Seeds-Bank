import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { localToday } from "../../libs/seeds";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls.js";
import InventorySection from "./InventorySection.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getSeedLots", "getSeedLot", "addSeedLot", "updateSeedLot", "deleteSeedLot", "updatePollination", "deletePollination",
  ])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
};
const renderPage = (search = "") =>
  renderWithProviders(
    <>
      <Routes>
        <Route path="/app/projects/:projectId/inventory" element={<InventorySection />} />
        <Route path="/app/projects/:projectId/lines" element={<p>Lines page</p>} />
      </Routes>
      <Where />
    </>,
    { authValue, route: `/app/projects/p1/inventory${search}` }
  );

const becomes = { lineName: "RA", startsNewLine: false, kind: "self", generation: 3, label: "RA-S3" };
const row = (n, over = {}) => ({
  pollinationId: n, lotId: n, projectId: "p1",
  mother: { plantId: `pl-${n}`, tag: `RA-S2-0${n}`, removed: false }, father: { plantId: `pl-${n}`, tag: `RA-S2-0${n}`, removed: false },
  isSelf: true, pollinatedOn: "2026-05-12", harvestedOn: "2026-08-03", seedCount: 64, sownCount: 20, remaining: 44, status: "hasSeed",
  storage: "Fridge 2", note: null, pollinationNote: null, canDelete: false, version: 3, pollinationVersion: 2, becomes, createdAt: "2026-05-12T10:00:00Z", ...over,
});
const noLot = (n, over = {}) => row(n, { lotId: null, harvestedOn: null, seedCount: null, sownCount: 0, remaining: null, status: "notHarvested", storage: null, version: null, canDelete: false, ...over });
const countLater = (n, over = {}) => row(n, { seedCount: null, sownCount: 0, remaining: null, status: "countLater", ...over });
const page = (items, over = {}) => ({ items, totalCount: items.length, page: 1, pageSize: 25, totalPages: 1, ...over });

let rows;
let stripRows;
let waiting;
const setup = ({ list = [row(1), countLater(2), noLot(3)], strip = [row(1, { remaining: 44 })], countLaterTotal = 1, notHarvestedTotal = 1, stripTotal } = {}) => {
  rows = list;
  stripRows = strip;
  waiting = { countLater: countLaterTotal, notHarvested: notHarvestedTotal };
  api.getSeedLots.mockImplementation(async (u, p, params) => {
    if (params.status === "hasSeed" && params.pageSize === 500) return page(stripRows, { totalCount: stripTotal ?? stripRows.length });
    if (params.pageSize === 1 && params.status === "countLater") return page([], { totalCount: waiting.countLater });
    if (params.pageSize === 1 && params.status === "notHarvested") return page([], { totalCount: waiting.notHarvested });
    return page(rows);
  });
};
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const lastListCall = () => api.getSeedLots.mock.calls.filter((c) => c[2].pageSize !== 500 && c[2].pageSize !== 1).pop()[2];
const rowOf = async (tag) => (await screen.findByRole("rowheader", { name: new RegExp(tag) })).closest("tr");
const openMenu = async (tag, item) => {
  await click(await screen.findByRole("button", { name: `More actions for ${tag}` }));
  await click(await screen.findByRole("menuitem", { name: item }));
};

beforeEach(() => {
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
  setup();
});

describe("Inventory on a desktop", () => {
  beforeEach(() => setViewport(1280));

  it("lists the rows by status with the right chip and button", async () => {
    renderPage();
    const hasSeed = await rowOf("RA-S2-01");
    expect(within(hasSeed).getByText("Has seed")).toBeInTheDocument();
    expect(within(hasSeed).getByText("64")).toBeInTheDocument();
    expect(within(hasSeed).getByText("44")).toBeInTheDocument();
    expect(within(hasSeed).getByText("RA-S3")).toBeInTheDocument();
    const count = await rowOf("RA-S2-02");
    expect(within(count).getByText("Count needed")).toBeInTheDocument();
    expect(within(count).getByRole("button", { name: "Enter count" })).toBeInTheDocument();
    const none = await rowOf("RA-S2-03");
    expect(within(none).getByText("Not harvested")).toBeInTheDocument();
    expect(within(none).getByRole("button", { name: "Add harvest" })).toBeInTheDocument();
    expect(screen.getByRole("table")).toHaveAccessibleName("Seed lots");
    expect(screen.getByRole("columnheader", { name: "Parent" })).toHaveAttribute("scope", "col");
  });

  it("reads the URL, writes filters back and returns to page 1", async () => {
    renderPage("?status=hasSeed&q=ra&sort=remaining&page=2&plantId=pl-1");
    await screen.findByRole("table");
    expect(lastListCall()).toMatchObject({ status: "hasSeed", q: "ra", sort: "remaining", plantId: "pl-1", page: 2, pageSize: 25 });
    expect(screen.getByRole("button", { name: /^Has seed/ })).toHaveAttribute("aria-pressed", "true");
    await click(screen.getByRole("button", { name: /^Used up/ }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("status=empty"));
    expect(screen.getByTestId("where").textContent).not.toContain("page=");
    fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "parent" } });
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("sort=parent"));
    expect(lastListCall()).toMatchObject({ status: "empty", sort: "parent" });
  });

  it("debounces the search and clears it", async () => {
    renderPage();
    await screen.findByRole("table");
    userEvent.type(screen.getByLabelText("Search by plant tag"), "ra-s2");
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("q=ra-s2"));
    expect(lastListCall().q).toBe("ra-s2");
    await click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).not.toContain("q="));
  });

  it("shows the plant filter chip with the plant's tag and removes it", async () => {
    setup({ list: [row(1)] });
    renderPage("?plantId=pl-1");
    expect(await screen.findByText("Plant RA-S2-01")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Plant RA-S2-01 (remove)" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).not.toContain("plantId"));
  });

  it("builds the seed strip from three reads, with chip counts and tap to filter", async () => {
    setup({ strip: [row(1, { remaining: 40 }), row(2, { remaining: 10 }), row(4, { remaining: 5, becomes: { ...becomes, label: "BG-S2" } }), row(5, { remaining: 7, becomes: null })], countLaterTotal: 4, notHarvestedTotal: 2 });
    renderPage();
    expect(await screen.findByText("62 seeds left")).toBeInTheDocument();
    expect(api.getSeedLots).toHaveBeenCalledWith("u1", "p1", { status: "hasSeed", pageSize: 500, sort: "remaining" });
    expect(api.getSeedLots).toHaveBeenCalledWith("u1", "p1", { status: "countLater", pageSize: 1 });
    expect(api.getSeedLots).toHaveBeenCalledWith("u1", "p1", { status: "notHarvested", pageSize: 1 });
    expect(screen.getByRole("button", { name: /50 seeds. Becomes RA-S3. 2 lots with seed/ })).toBeInTheDocument();
    expect(screen.getByText("Cannot be sown")).toBeInTheDocument();
    expect(screen.getByText("4 lots to count, 2 not harvested")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Has seed 4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Count needed 4" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Not harvested 2" })).toBeInTheDocument();
    await click(screen.getByRole("button", { name: /Waiting|4 lots to count/ }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("status=countLater"));
  });

  it("hides the seed total when nothing has seed yet", async () => {
    setup({ strip: [], countLaterTotal: 2, notHarvestedTotal: 0 });
    renderPage();
    expect(await screen.findByText("2 lots to count")).toBeInTheDocument();
    expect(screen.queryByText(/seeds left/)).not.toBeInTheDocument();
  });

  it("says the strip is partial above 500 lots, and hides it when its reads fail", async () => {
    setup({ strip: [row(1)], stripTotal: 600 });
    const first = renderPage();
    expect(await screen.findByText("At least 44 seeds left")).toBeInTheDocument();
    expect(screen.getByText("Showing the 500 lots with the most seed. Filter the list below for the rest.")).toBeInTheDocument();
    first.unmount();

    api.getSeedLots.mockImplementation(async (u, p, params) => {
      if (params.pageSize === 500) throw httpError(500);
      return page(rows);
    });
    renderPage();
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.queryByText("Seed for next season")).not.toBeInTheDocument();
  });

  it("shows the empty states, load errors and the refreshing bar", async () => {
    setup({ list: [], strip: [], countLaterTotal: 0, notHarvestedTotal: 0 });
    const first = renderPage();
    expect(await screen.findByRole("heading", { name: "No seed yet" })).toBeInTheDocument();
    expect(screen.getByText("Mark a kept plant selfed on the Select page. When the fruit is ripe, add the seed count here.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Lines & populations" })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.queryByText("Seed for next season")).not.toBeInTheDocument();
    first.unmount();

    setup({ list: [] });
    const second = renderPage("?status=empty");
    expect(await screen.findByRole("heading", { name: "No lots match." })).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Show all lots" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).not.toContain("status"));
    second.unmount();

    api.getSeedLots.mockReturnValue(new Promise(() => {}));
    const third = renderPage();
    expect(await screen.findByRole("status", { name: "Loading seed lots" })).toBeInTheDocument();
    third.unmount();

    api.getSeedLots.mockRejectedValue(httpError(500));
    const fourth = renderPage();
    expect(await screen.findByText("Could not load your seed lots. Check your connection and try again.")).toBeInTheDocument();
    fourth.unmount();
    api.getSeedLots.mockRejectedValue(httpError(429));
    const fifth = renderPage();
    expect(await screen.findByText("You are going a bit fast. Wait a moment, then try again.")).toBeInTheDocument();
    fifth.unmount();
    api.getSeedLots.mockRejectedValue(httpError(403));
    renderPage();
    expect(await screen.findByText("You do not have permission to see this project's seed.")).toBeInTheDocument();
  });

  it("retries a failed load", async () => {
    api.getSeedLots.mockRejectedValueOnce(httpError(500));
    setup();
    api.getSeedLots.mockRejectedValueOnce(httpError(500));
    renderPage();
    await click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("pages with the table pagination and totalCount", async () => {
    api.getSeedLots.mockImplementation(async (u, p, params) => (params.pageSize <= 1 || params.pageSize === 500 ? page([]) : page([row(1)], { totalCount: 60, totalPages: 3 })));
    renderPage();
    expect(await screen.findByText("1–25 of 60")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Go to next page" }));
    await waitFor(() => expect(screen.getByTestId("where")).toHaveTextContent("page=2"));
    expect(lastListCall()).toMatchObject({ page: 2, pageSize: 25 });
  });
});

describe("Inventory on a phone", () => {
  beforeEach(() => setViewport(390));

  it("shows a card per row with the status button and the parent-removed line", async () => {
    setup({ list: [row(1, { becomes: null }), countLater(2), noLot(3)] });
    renderPage();
    const first = (await screen.findByRole("heading", { name: /RA-S2-01/ })).closest("li");
    expect(within(first).getByText("Becomes no line: a parent was removed")).toBeInTheDocument();
    expect(within(first).getByText("Pollinated 12 May · Harvested 3 Aug")).toBeInTheDocument();
    expect(within(first).getByText("Seeds")).toBeInTheDocument();
    expect(within(first).getByText("Fridge 2")).toBeInTheDocument();
    const second = screen.getByRole("heading", { name: /RA-S2-02/ }).closest("li");
    expect(within(second).getByText("Seed count not entered")).toBeInTheDocument();
    expect(within(second).getByRole("button", { name: "Enter count" })).toBeInTheDocument();
    const third = screen.getByRole("heading", { name: /RA-S2-03/ }).closest("li");
    expect(within(third).getByText("Pollinated 12 May · Not harvested")).toBeInTheDocument();
    expect(within(third).getByRole("button", { name: "Add harvest" })).toBeInTheDocument();
  });

  it("shows more with the totalCount", async () => {
    api.getSeedLots.mockImplementation(async (u, p, params) => (params.pageSize <= 1 || params.pageSize === 500 ? page([]) : page(Array.from({ length: Math.min(25, 40 - (params.page - 1) * 25) }, (_, i) => row((params.page - 1) * 25 + i + 1)), { totalCount: 40 })));
    renderPage();
    await click(await screen.findByRole("button", { name: "Show 15 more (15 left)" }));
    expect(await screen.findByRole("heading", { name: /RA-S2-040/ })).toBeInTheDocument();
    expect(lastListCall()).toMatchObject({ page: 2, pageSize: 25 });
  });

  it("uses 44px status chips that say which one is pressed", async () => {
    renderPage();
    const all = await screen.findByRole("button", { name: "All" });
    expect(all).toHaveAttribute("aria-pressed", "true");
    expect(all).toHaveStyle({ height: "44px" });
  });
});

describe("Add harvest", () => {
  beforeEach(() => setViewport(1280));
  const openAdd = async () => click(within(await rowOf("RA-S2-03")).getByRole("button", { name: "Add harvest" }));

  it("posts an empty-count harvest with today's date and trims text", async () => {
    api.addSeedLot.mockResolvedValue(row(3));
    renderPage();
    await openAdd();
    const dialog = await screen.findByRole("dialog", { name: "Add harvest" });
    expect(within(dialog).getByText("RA-S2-03 · pollinated 12 May")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Harvest date")).toHaveValue(localToday());
    expect(within(dialog).getByLabelText("Seeds counted")).toHaveFocus();
    userEvent.type(within(dialog).getByLabelText("Storage place (optional)"), "  Box B ");
    await click(within(dialog).getByRole("button", { name: "Save harvest" }));
    await waitFor(() => expect(api.addSeedLot).toHaveBeenCalledWith("u1", "p1", 3, { harvestedOn: localToday(), storage: "Box B" }));
    expect(await screen.findByText("Harvest saved. Add the seed count when you have it.")).toBeInTheDocument();
    await waitFor(() => expect(api.getSeedLots.mock.calls.filter((c) => c[2].pageSize === 25).length).toBeGreaterThanOrEqual(2));
  });

  it("posts a count and says Harvest saved", async () => {
    api.addSeedLot.mockResolvedValue(row(3));
    renderPage();
    await openAdd();
    userEvent.type(await screen.findByLabelText("Seeds counted"), "120");
    await click(screen.getByRole("button", { name: "Save harvest" }));
    await waitFor(() => expect(api.addSeedLot).toHaveBeenCalledWith("u1", "p1", 3, { harvestedOn: localToday(), seedCount: 120 }));
    expect(await screen.findByText("Harvest saved.")).toBeInTheDocument();
  });

  it("checks the count and the date before sending", async () => {
    renderPage();
    await openAdd();
    userEvent.type(await screen.findByLabelText("Seeds counted"), "1.5");
    fireEvent.change(screen.getByLabelText("Harvest date"), { target: { value: "2026-01-01" } });
    await click(screen.getByRole("button", { name: "Save harvest" }));
    expect(await screen.findByText("A seed count is a whole number from 0 to 100,000.")).toBeInTheDocument();
    expect(screen.getByText("The harvest cannot be before the pollination.")).toBeInTheDocument();
    expect(screen.getByLabelText("Seeds counted")).toHaveAttribute("aria-invalid", "true");
    expect(api.addSeedLot).not.toHaveBeenCalled();
  });

  it("shows server errors in both shapes under the field, and quota in an alert", async () => {
    renderPage();
    await openAdd();
    api.addSeedLot.mockRejectedValueOnce(httpError(400, { title: "t", errors: { "Request.SeedCount": ["Too many seeds."] } }));
    await click(await screen.findByRole("button", { name: "Save harvest" }));
    expect(await screen.findByText("Too many seeds.")).toBeInTheDocument();
    api.addSeedLot.mockRejectedValueOnce(httpError(400, { message: "Harvest is before the pollination.", field: "harvestedOn", code: "invalid_input" }));
    await click(screen.getByRole("button", { name: "Save harvest" }));
    expect(await screen.findByText("Harvest is before the pollination.")).toBeInTheDocument();
    api.addSeedLot.mockRejectedValueOnce(httpError(400, { message: "This project is at its limit of 20000 lots.", code: "quota_exceeded" }));
    await click(screen.getByRole("button", { name: "Save harvest" }));
    expect(await screen.findByText("This project is at its limit of 20000 lots.")).toBeInTheDocument();
  });

  it("keeps the input on 429 and network errors, and handles a removed pollination", async () => {
    renderPage();
    await openAdd();
    userEvent.type(await screen.findByLabelText("Seeds counted"), "9");
    api.addSeedLot.mockRejectedValueOnce(httpError(429));
    await click(screen.getByRole("button", { name: "Save harvest" }));
    expect(await screen.findByText("Too many requests. Wait a few seconds, then try again. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getByLabelText("Seeds counted")).toHaveValue("9");
    api.addSeedLot.mockRejectedValueOnce(new Error("Network Error"));
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Could not save. Check your connection and try again. Nothing was saved.")).toBeInTheDocument();
    api.addSeedLot.mockRejectedValueOnce(httpError(404));
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This pollination was removed elsewhere.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Refresh the list" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("adds another harvest to the same pollination", async () => {
    api.addSeedLot.mockResolvedValue(row(1));
    renderPage();
    await openMenu("RA-S2-01", "Add another harvest");
    const dialog = await screen.findByRole("dialog", { name: "Add another harvest" });
    await waitFor(() => expect(api.getSeedLots).toHaveBeenCalledWith("u1", "p1", { pollinationId: 1, pageSize: 1 }));
    expect(await within(dialog).findByText("This plant already has 3 lots.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Save harvest" }));
    await waitFor(() => expect(api.addSeedLot).toHaveBeenCalledWith("u1", "p1", 1, { harvestedOn: localToday() }));
  });
});

describe("Edit harvest", () => {
  beforeEach(() => setViewport(1280));
  const openEdit = async () => click(await screen.findByRole("button", { name: /Edit harvest of RA-S2-01/ }));

  it("prefills, sets the count minimum to what was sown and waits for a change", async () => {
    renderPage();
    await openEdit();
    const dialog = await screen.findByRole("dialog", { name: "Edit harvest" });
    expect(within(dialog).getByLabelText("Seeds counted")).toHaveValue("64");
    expect(within(dialog).getByLabelText("Seeds counted")).toHaveAttribute("min", "20");
    expect(within(dialog).getByLabelText("Harvest date")).toHaveValue("2026-08-03");
    expect(within(dialog).getByLabelText("Storage place (optional)")).toHaveValue("Fridge 2");
    expect(within(dialog).getByText("Sown so far: 20 seeds · Left: 44")).toBeInTheDocument();
    expect(within(dialog).getByText("20 seeds are already sown, so the count cannot be lower.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("hides Left when the lot has no count", async () => {
    renderPage();
    await click(within(await rowOf("RA-S2-02")).getByRole("button", { name: "Enter count" }));
    expect(await screen.findByText("Sown so far: 0 seeds")).toBeInTheDocument();
  });

  it("sends every field and the version", async () => {
    api.updateSeedLot.mockResolvedValue(row(1));
    renderPage();
    await openEdit();
    const count = await screen.findByLabelText("Seeds counted");
    userEvent.clear(count);
    userEvent.type(count, "70");
    userEvent.clear(screen.getByLabelText("Storage place (optional)"));
    await click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateSeedLot).toHaveBeenCalledWith("u1", "p1", 1, { harvestedOn: "2026-08-03", seedCount: 70, storage: null, note: null, version: 3 }));
    expect(await screen.findByText("Changes saved.")).toBeInTheDocument();
  });

  it("blocks a count below what was sown and shows the server's below_sown", async () => {
    renderPage();
    await openEdit();
    const count = await screen.findByLabelText("Seeds counted");
    userEvent.clear(count);
    userEvent.type(count, "10");
    await click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findAllByText("20 seeds are already sown, so the count cannot be lower.")).not.toHaveLength(0);
    expect(count).toHaveAttribute("aria-invalid", "true");
    expect(api.updateSeedLot).not.toHaveBeenCalled();
    userEvent.clear(count);
    userEvent.type(count, "25");
    api.updateSeedLot.mockRejectedValueOnce(httpError(409, { message: "Only 5 seeds left to count.", field: "seedCount", code: "below_sown" }));
    await click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Only 5 seeds left to count.")).toBeInTheDocument();
  });

  it("never overwrites on a version conflict: Load the latest replaces the form", async () => {
    api.updateSeedLot.mockRejectedValueOnce(httpError(409, { message: "m", field: "version", code: "version_conflict" }));
    api.getSeedLot.mockResolvedValue(row(1, { seedCount: 80, remaining: 60, version: 4 }));
    renderPage();
    await openEdit();
    const count = await screen.findByLabelText("Seeds counted");
    userEvent.clear(count);
    userEvent.type(count, "70");
    await click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("This lot was changed somewhere else. Your edits were not saved.")).toBeInTheDocument();
    expect(api.updateSeedLot).toHaveBeenCalledTimes(1);
    await click(screen.getByRole("button", { name: "Load the latest" }));
    await waitFor(() => expect(screen.getByLabelText("Seeds counted")).toHaveValue("80"));
    expect(api.getSeedLot).toHaveBeenCalledWith("u1", "p1", 1);
    userEvent.type(screen.getByLabelText("Note (optional)"), "x");
    api.updateSeedLot.mockResolvedValue(row(1));
    await click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.updateSeedLot).toHaveBeenLastCalledWith("u1", "p1", 1, expect.objectContaining({ version: 4, seedCount: 80, note: "x" })));
  });

  it("explains a lot removed elsewhere", async () => {
    api.updateSeedLot.mockRejectedValueOnce(httpError(404));
    renderPage();
    await openEdit();
    userEvent.type(await screen.findByLabelText("Note (optional)"), "x");
    await click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("This lot was removed elsewhere.")).toBeInTheDocument();
  });

  it("opens the edit sheet from Enter count with the count field focused", async () => {
    renderPage();
    await click(within(await rowOf("RA-S2-02")).getByRole("button", { name: "Enter count" }));
    expect(await screen.findByRole("dialog", { name: "Edit harvest" })).toBeInTheDocument();
    expect(screen.getByLabelText("Seeds counted")).toHaveFocus();
  });
});

describe("Edit pollination", () => {
  beforeEach(() => setViewport(1280));

  it("sends the date, the note and the pollination version", async () => {
    api.updatePollination.mockResolvedValue({});
    renderPage();
    await openMenu("RA-S2-01", "Edit pollination date and note");
    const dialog = await screen.findByRole("dialog", { name: "Edit pollination" });
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Pollination date"), { target: { value: "2026-05-10" } });
    userEvent.type(within(dialog).getByLabelText("Note (optional)"), "Bagged");
    await click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updatePollination).toHaveBeenCalledWith("u1", "p1", 1, { pollinatedOn: "2026-05-10", note: "Bagged", version: 2 }));
    expect(await screen.findByText("Pollination saved.")).toBeInTheDocument();
  });

  it("shows a date after a harvest under the field and a version conflict", async () => {
    renderPage();
    await openMenu("RA-S2-01", "Edit pollination date and note");
    userEvent.type(await screen.findByLabelText("Note (optional)"), "a");
    api.updatePollination.mockRejectedValueOnce(httpError(400, { message: "The pollination cannot be later than a harvest of its seed.", field: "pollinatedOn", code: "invalid_input" }));
    await click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The pollination cannot be later than a harvest of its seed.")).toBeInTheDocument();
    api.updatePollination.mockRejectedValueOnce(httpError(409, { message: "m", code: "version_conflict" }));
    await click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("This pollination was changed somewhere else. Your edits were not saved.")).toBeInTheDocument();
  });
});

describe("Delete", () => {
  beforeEach(() => setViewport(1280));

  it("disables Delete this lot with a caption when seed was sown", async () => {
    renderPage();
    await click(await screen.findByRole("button", { name: "More actions for RA-S2-01" }));
    const item = await screen.findByRole("menuitem", { name: /Delete this lot/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(within(item).getByText("Seed from this lot was sown.")).toBeInTheDocument();
  });

  it("confirms, deletes a lot and says what is left", async () => {
    setup({ list: [row(1, { canDelete: true, seedCount: null, remaining: null, status: "countLater", sownCount: 0 })] });
    api.deleteSeedLot.mockResolvedValue(undefined);
    renderPage();
    await openMenu("RA-S2-01", "Delete this lot");
    const dialog = await screen.findByRole("dialog", { name: "Delete this lot?" });
    expect(within(dialog).getByText("RA-S2-01 · harvested 3 Aug · seed not counted. The record is removed. No plants are affected.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Delete lot" }));
    await waitFor(() => expect(api.deleteSeedLot).toHaveBeenCalledWith("u1", "p1", 1));
    expect(await screen.findByText("Lot deleted. The pollination is still in the list as Not harvested.")).toBeInTheDocument();
  });

  it("deletes a pollination with no lot, and the menu offers it only there", async () => {
    api.deletePollination.mockResolvedValue(undefined);
    renderPage();
    await openMenu("RA-S2-03", "Delete this pollination");
    const dialog = await screen.findByRole("dialog", { name: "Delete this pollination?" });
    expect(within(dialog).getByText("RA-S2-03 · pollinated 12 May. The record is removed. No plants are affected.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Delete pollination" }));
    await waitFor(() => expect(api.deletePollination).toHaveBeenCalledWith("u1", "p1", 3));
    expect(await screen.findByText("Pollination deleted.")).toBeInTheDocument();
  });

  it("Keep closes without a request", async () => {
    renderPage();
    await openMenu("RA-S2-03", "Delete this pollination");
    await click(await screen.findByRole("button", { name: "Keep" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.deletePollination).not.toHaveBeenCalled();
  });

  it("explains has_sowings", async () => {
    renderPage();
    await openMenu("RA-S2-03", "Delete this pollination");
    api.deletePollination.mockRejectedValueOnce(httpError(409, { message: "m", code: "has_sowings" }));
    await click(await screen.findByRole("button", { name: "Delete pollination" }));
    expect(await screen.findByText("Seeds from this lot were sown, so it cannot be deleted.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("explains has_lots and offers a refresh", async () => {
    renderPage();
    await openMenu("RA-S2-03", "Delete this pollination");
    api.deletePollination.mockRejectedValueOnce(httpError(409, { message: "m", code: "has_lots" }));
    await click(await screen.findByRole("button", { name: "Delete pollination" }));
    expect(await screen.findByText("This pollination now has seed lots. Refresh the list and delete the lot first.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Refresh the list" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("treats a 404 as already deleted", async () => {
    renderPage();
    await openMenu("RA-S2-03", "Delete this pollination");
    api.deletePollination.mockRejectedValueOnce(httpError(404));
    await click(await screen.findByRole("button", { name: "Delete pollination" }));
    expect(await screen.findByText("It was already deleted.", {}, { timeout: 3000 })).toBeInTheDocument();
  });
});
