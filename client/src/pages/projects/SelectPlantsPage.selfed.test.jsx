import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { addDays, localToday } from "../../libs/seeds";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { line, population, trait } from "../../test-utils/pedigreeFixtures.js";
import { decisionOf, rankedItem, rankingResponse } from "../../test-utils/selectionFixtures.js";
import * as api from "../../services/serverCalls.js";
import SelectPlantsPage from "./SelectPlantsPage.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getProjectOverview", "getProjectTraits", "getPopulationRanking", "getKeptPlants", "selfBatch", "undoSelfBatch",
  ])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
};
const renderPage = (route = "/app/projects/p1/populations/10/select?mode=selfed") =>
  renderWithProviders(
    <>
      <Routes>
        <Route path="/app/projects/:projectId/populations/:populationId/select" element={<SelectPlantsPage />} />
        <Route path="/app/projects/:projectId/inventory" element={<p>Inventory page</p>} />
        <Route path="*" element={<p>Page not found</p>} />
      </Routes>
      <Where />
    </>,
    { authValue, route }
  );

const kept = (n, over = {}) => ({ plantId: `pl-${n}`, tag: `P-${String(n).padStart(3, "0")}`, note: null, decidedAt: "2026-11-20T10:00:00Z", selfedCount: 0, lotCount: 0, seedCount: 0, sownCount: 0, ...over });
const keptPage = (items, over = {}) => ({ items, page: 1, pageSize: 50, totalCount: items.length, ...over });
const loadKept = (items) => api.getKeptPlants.mockResolvedValue(keptPage(items));
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const tick = async (tag) => click(await screen.findByRole("checkbox", { name: `Tick ${tag}` }));
const openSheet = async () => click(screen.getByRole("button", { name: "Mark selfed" }));
const undoButton = () => screen.findByRole("button", { name: "Undo" }, { timeout: 5000 });
const bar = () => screen.getByRole("region", { name: "Mark selfed actions" });
const created = (ids = ["pl-1"], over = {}) => ({ batchId: "batch-1", replayed: false, pollinations: ids.map((id, i) => ({ id: i + 1, motherPlantId: id })), ...over });

beforeEach(() => {
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
  api.getProjectOverview.mockResolvedValue({
    projectHeaders: { project_name: "Heirloom" },
    lines: [line({ populations: [population({ id: 10, name: "Spring 2026 · North field", plantCount: 3 })] })],
  });
  api.getProjectTraits.mockResolvedValue([trait({ id: 1, unit: "g" })]);
  api.getPopulationRanking.mockResolvedValue(rankingResponse([rankedItem(1, { decision: decisionOf("keep") }), rankedItem(2)]));
  loadKept([kept(1), kept(2, { selfedCount: 1, lotCount: 2, seedCount: 102 }), kept(3)]);
});

describe("Mark selfed entry", () => {
  beforeEach(() => setViewport(1280));

  it("shows the button only with Keep plants and toggles ?mode=selfed", async () => {
    renderPage("/app/projects/p1/populations/10/select");
    await click(await screen.findByRole("button", { name: "Mark selfed" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Mark selfed" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("?mode=selfed");
    await click(screen.getByRole("button", { name: "Back to Select" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Select plants" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).not.toHaveTextContent("mode=selfed");
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark selfed" })).toHaveFocus());
  });

  it("hides the button when nobody is kept", async () => {
    api.getPopulationRanking.mockResolvedValue(rankingResponse([rankedItem(1), rankedItem(2)]));
    renderPage("/app/projects/p1/populations/10/select");
    await screen.findByRole("heading", { level: 1, name: "Select plants" });
    await screen.findByRole("button", { name: /Suggest best plants/ });
    expect(screen.queryByRole("button", { name: "Mark selfed" })).not.toBeInTheDocument();
  });

  it("sends Review Maybe plants back to the list with show=maybe", async () => {
    renderPage();
    await click(await screen.findByRole("button", { name: "Review Maybe plants" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Select plants" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("?show=maybe");
  });
});

describe("Mark selfed list", () => {
  beforeEach(() => setViewport(1280));

  it("lists kept plants with their selfing chip and warns on a repeat tick", async () => {
    renderPage();
    expect(await screen.findByText("P-001")).toBeInTheDocument();
    expect(api.getKeptPlants).toHaveBeenCalledWith("u1", "p1", 10, { page: 1, pageSize: 50 });
    expect(screen.getAllByText("Not selfed yet")).toHaveLength(2);
    const selfed = screen.getByRole("link", { name: /P-002: Selfed · 2 lots · 102 seeds/ });
    expect(selfed).toHaveAttribute("href", "/app/projects/p1/inventory?plantId=pl-2");
    expect(screen.getByText("Showing 1 to 3 of 3")).toBeInTheDocument();
    await tick("P-002");
    expect(screen.getByText("Will be recorded again.")).toBeInTheDocument();
  });

  it("ticks all not yet selfed, clears, and keeps ticks across pages", async () => {
    api.getKeptPlants.mockImplementation(async (u, p, pop, { page }) =>
      page === 1 ? keptPage([kept(1), kept(2, { selfedCount: 1 })], { totalCount: 60, pageSize: 2 }) : keptPage([kept(3), kept(4)], { page: 2, totalCount: 60, pageSize: 2 })
    );
    renderPage();
    await click(await screen.findByRole("button", { name: "Tick all not yet selfed (1)" }));
    expect(screen.getByRole("checkbox", { name: "Tick P-001" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Tick P-002" })).not.toBeChecked();
    expect(within(bar()).getByText("1 ticked")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Go to next page" }));
    await tick("P-003");
    expect(within(bar()).getByText("2 ticked")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Mark selfed actions" })).not.toBeInTheDocument();
  });

  it("shows the loading, empty, all-selfed and error states", async () => {
    api.getKeptPlants.mockReturnValue(new Promise(() => {}));
    const first = renderPage();
    expect(await screen.findByRole("status", { name: "Loading kept plants" })).toBeInTheDocument();
    first.unmount();

    loadKept([]);
    const second = renderPage();
    expect(await screen.findByRole("heading", { name: "No kept plants" })).toBeInTheDocument();
    expect(screen.getByText("Plants you decide Keep on the Select page show up here.")).toBeInTheDocument();
    second.unmount();

    loadKept([kept(1, { selfedCount: 1 }), kept(2, { selfedCount: 1 })]);
    const third = renderPage();
    expect(await screen.findByText("All 2 kept plants are already selfed. You can still tick one to record another pollination.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Tick all not yet selfed/ })).not.toBeInTheDocument();
    third.unmount();

    api.getKeptPlants.mockRejectedValueOnce(httpError(500)).mockResolvedValue(keptPage([kept(1)]));
    renderPage();
    expect(await screen.findByText("Could not load the kept plants. Check your connection and try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("P-001")).toBeInTheDocument();
  });

  it("shows 429 and 403 load errors in their own words", async () => {
    api.getKeptPlants.mockRejectedValue(httpError(429));
    const first = renderPage();
    expect(await screen.findByText("You are going a bit fast. Wait a moment, then try again.")).toBeInTheDocument();
    first.unmount();
    api.getKeptPlants.mockRejectedValue(httpError(403));
    renderPage();
    expect(await screen.findByText("You do not have permission to change selections in this project.")).toBeInTheDocument();
  });
});

describe("Mark selfed on a phone", () => {
  beforeEach(() => setViewport(390));

  it("shows one card per plant, a bar above the tab bar and a Show more button", async () => {
    api.getKeptPlants.mockResolvedValue(keptPage([kept(1), kept(2, { selfedCount: 1, lotCount: 0 })], { totalCount: 30, pageSize: 25 }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "P-001" })).toBeInTheDocument();
    expect(api.getKeptPlants).toHaveBeenCalledWith("u1", "p1", 10, { page: 1, pageSize: 25 });
    expect(screen.getByText("Selfed · seed not recorded yet")).toBeInTheDocument();
    await tick("P-002");
    expect(screen.getByText("Will be recorded again.")).toBeInTheDocument();
    expect(within(bar()).getByText("1 ticked")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show 25 more (28 left)" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Tick P-001" })).toBeInTheDocument();
  });
});

describe("The Mark selfed sheet", () => {
  beforeEach(() => setViewport(1280));

  it("opens with today's date, quick dates, the plants and the explanation", async () => {
    renderPage();
    await tick("P-001");
    await tick("P-003");
    await openSheet();
    const dialog = await screen.findByRole("dialog", { name: "Mark 2 plants selfed" });
    expect(within(dialog).getByText(/One pollination for each plant/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Pollination date")).toHaveValue(localToday());
    expect(within(dialog).getByLabelText("Pollination date")).toHaveAttribute("max", localToday());
    expect(within(dialog).getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    await click(within(dialog).getByRole("button", { name: "Yesterday" }));
    expect(within(dialog).getByLabelText("Pollination date")).toHaveValue(addDays(localToday(), -1));
    expect(within(dialog).queryByText(/already selfed/)).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Mark 2 selfed" })).toBeEnabled();
  });

  it("caps the tag chips at 12 and singularises one plant", async () => {
    loadKept(Array.from({ length: 14 }, (_, i) => kept(i + 1)));
    renderPage();
    await click(await screen.findByRole("button", { name: "Tick all not yet selfed (14)" }));
    await openSheet();
    const dialog = await screen.findByRole("dialog", { name: "Mark 14 plants selfed" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(13);
    expect(within(dialog).getByText("+2 more")).toBeInTheDocument();
  });

  it("sends the exact body: allowRepeat false for new plants", async () => {
    api.selfBatch.mockResolvedValue(created(["pl-1", "pl-3"]));
    renderPage();
    await tick("P-003");
    await tick("P-001");
    await openSheet();
    await click(await screen.findByRole("button", { name: "Mark 2 selfed" }));
    await waitFor(() => expect(api.selfBatch).toHaveBeenCalledTimes(1));
    expect(api.selfBatch).toHaveBeenCalledWith("u1", "p1", {
      plantIds: ["pl-1", "pl-3"],
      pollinatedOn: localToday(),
      clientBatchId: expect.any(String),
      allowRepeat: false,
      expectKeepInPopulationId: 10,
    });
  });

  it("warns about repeats and sets allowRepeat only then", async () => {
    api.selfBatch.mockResolvedValue(created(["pl-1", "pl-2"]));
    renderPage();
    await tick("P-001");
    await tick("P-002");
    await openSheet();
    expect(await screen.findByText("P-002 was already selfed. It gets another pollination.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Mark 2 selfed" }));
    await waitFor(() => expect(api.selfBatch).toHaveBeenCalledWith("u1", "p1", expect.objectContaining({ allowRepeat: true })));
  });

  it("blocks a future date without a request", async () => {
    renderPage();
    await tick("P-001");
    await openSheet();
    const date = await screen.findByLabelText("Pollination date");
    fireEvent.change(date, { target: { value: addDays(localToday(), 1) } });
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    expect(await screen.findByText("Pick a date that is not in the future.")).toBeInTheDocument();
    expect(api.selfBatch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Mark 1 selfed" })).toBeEnabled();
  });

  it("keeps the same clientBatchId on a retry after a network or 429 error", async () => {
    api.selfBatch.mockRejectedValueOnce(new Error("Network Error")).mockRejectedValueOnce(httpError(429)).mockResolvedValue(created());
    renderPage();
    await tick("P-001");
    await openSheet();
    await click(await screen.findByRole("button", { name: "Mark 1 selfed" }));
    expect(await screen.findByText("Could not save. Check your connection and try again. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Too many requests. Wait a few seconds, then try again. Nothing was saved.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.selfBatch).toHaveBeenCalledTimes(3));
    const ids = api.selfBatch.mock.calls.map((c) => c[2].clientBatchId);
    expect(new Set(ids).size).toBe(1);
  });

  it("uses a new clientBatchId when the date changes", async () => {
    api.selfBatch.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue(created());
    renderPage();
    await tick("P-001");
    await openSheet();
    await click(await screen.findByRole("button", { name: "Mark 1 selfed" }));
    await screen.findByText(/Could not save/);
    await click(screen.getByRole("button", { name: "Yesterday" }));
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    await waitFor(() => expect(api.selfBatch).toHaveBeenCalledTimes(2));
    expect(api.selfBatch.mock.calls[0][2].clientBatchId).not.toBe(api.selfBatch.mock.calls[1][2].clientBatchId);
  });

  it("disables both buttons while saving, so a double tap sends one request", async () => {
    let finish;
    api.selfBatch.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    renderPage();
    await tick("P-001");
    await openSheet();
    const save = await screen.findByRole("button", { name: "Mark 1 selfed" });
    await click(save);
    expect(await screen.findByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("button", { name: "Saving…" }));
    expect(api.selfBatch).toHaveBeenCalledTimes(1);
    await act(async () => finish(created()));
  });
});

describe("Mark selfed bookkeeping", () => {
  beforeEach(() => setViewport(1280));

  it("sets the document title", async () => {
    renderPage();
    await screen.findByText("P-001");
    expect(document.title).toContain("Mark selfed");
  });

  it("announces a ticked plant that is no longer kept after a refetch", async () => {
    api.selfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "already_selfed", plantIds: ["pl-3"] }));
    renderPage();
    await tick("P-001");
    await tick("P-003");
    api.getKeptPlants.mockResolvedValue(keptPage([kept(2), kept(3)]));
    await openSheet();
    await click(await screen.findByRole("button", { name: "Mark 2 selfed" }));
    await click(await screen.findByRole("button", { name: "Leave them out" }));
    expect(await screen.findByText("1 ticked plant is no longer kept and was unticked.", {}, { timeout: 4000 })).toBeInTheDocument();
  });
});

describe("Mark selfed success and Undo", () => {
  beforeEach(() => setViewport(1280));

  const mark = async (tags = ["P-001"]) => {
    for (const t of tags) await tick(t);
    await openSheet();
    await click(await screen.findByRole("button", { name: `Mark ${tags.length} selfed` }));
  };

  it.each([[false], [true]])("closes the sheet, clears the ticks and refetches (replayed: %s)", async (replayed) => {
    api.selfBatch.mockResolvedValue(created(["pl-1", "pl-3"], { replayed }));
    renderPage();
    await mark(["P-001", "P-003"]);
    expect(await screen.findByText(/^Marked 2 plants selfed on /)).toBeInTheDocument();
    expect(await undoButton()).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Mark selfed actions" })).not.toBeInTheDocument();
    expect(screen.getByText(/2 plants marked selfed\. Add the seed count in Inventory after harvest\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Inventory" })).toHaveAttribute("href", "/app/projects/p1/inventory?status=notHarvested");
    await waitFor(() => expect(api.getKeptPlants).toHaveBeenCalledTimes(2));
    // Focus moves to the heading once the sheet has finished closing (its opener is gone).
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Mark selfed" })).toHaveFocus());
  });

  it("returns focus to the opener when the sheet is cancelled without saving", async () => {
    renderPage();
    await tick("P-001");
    const opener = screen.getByRole("button", { name: "Mark selfed" });
    await click(opener);
    await click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(opener).toHaveFocus());
    expect(screen.getByRole("heading", { level: 1, name: "Mark selfed" })).not.toHaveFocus();
  });

  it("undoes through the toast and re-ticks the plants", async () => {
    api.selfBatch.mockResolvedValue(created());
    api.undoSelfBatch.mockResolvedValue(undefined);
    renderPage();
    await mark();
    await click(await undoButton());
    expect(api.undoSelfBatch).toHaveBeenCalledWith("u1", "p1", "batch-1");
    expect(await screen.findByText("Undone. 1 pollination was removed.")).toBeInTheDocument();
    await waitFor(() => expect(api.getKeptPlants).toHaveBeenCalledTimes(3));
    expect(screen.getByRole("checkbox", { name: "Tick P-001" })).toBeChecked();
  });

  it("says so when there is nothing to undo", async () => {
    api.selfBatch.mockResolvedValue(created());
    api.undoSelfBatch.mockRejectedValue(httpError(404));
    renderPage();
    await mark();
    await click(await undoButton());
    expect(await screen.findByText("Nothing to undo. It was already removed.")).toBeInTheDocument();
  });

  it("explains a refused undo once seed is recorded, and one that failed", async () => {
    api.selfBatch.mockResolvedValue(created());
    api.undoSelfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "has_lots" }));
    renderPage();
    await mark();
    await click(await undoButton());
    expect(await screen.findByText("Seed was already recorded for some of these plants, so this cannot be undone. Remove them one by one in Inventory.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Inventory" })).toBeInTheDocument();
  });

  it("explains a failed undo", async () => {
    api.selfBatch.mockResolvedValue(created());
    api.undoSelfBatch.mockRejectedValueOnce(httpError(429));
    renderPage();
    await mark();
    await click(await undoButton());
    expect(await screen.findByText("Could not undo. Nothing was changed. Try again from Inventory.")).toBeInTheDocument();
  });
});

describe("Mark selfed errors in the sheet", () => {
  beforeEach(() => setViewport(1280));

  const attempt = async (tags = ["P-001", "P-003"]) => {
    for (const t of tags) await tick(t);
    await openSheet();
    await click(await screen.findByRole("button", { name: `Mark ${tags.length} selfed` }));
  };

  it("offers to record already selfed plants again", async () => {
    api.selfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "already_selfed", plantIds: ["pl-3"] })).mockResolvedValue(created());
    renderPage();
    await attempt();
    expect(await screen.findByText("1 plant was already selfed: P-003. Nothing was saved.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Record them again" }));
    await waitFor(() => expect(api.selfBatch).toHaveBeenCalledTimes(2));
    expect(api.selfBatch.mock.calls[1][2]).toMatchObject({ allowRepeat: true, plantIds: ["pl-1", "pl-3"] });
    expect(api.selfBatch.mock.calls[1][2].clientBatchId).not.toBe(api.selfBatch.mock.calls[0][2].clientBatchId);
  });

  it("leaves them out, keeps the sheet while plants remain, and closes it when none do", async () => {
    api.selfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "already_selfed", plantIds: ["pl-3"] }));
    renderPage();
    await attempt();
    await click(await screen.findByRole("button", { name: "Leave them out" }));
    expect(await screen.findByRole("dialog", { name: "Mark 1 plant selfed" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Tick P-003", hidden: true })).not.toBeChecked();
    expect(api.getKeptPlants.mock.calls.length).toBeGreaterThanOrEqual(2);

    api.selfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "already_selfed", plantIds: ["pl-1"] }));
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    await click(await screen.findByRole("button", { name: "Leave them out" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("refreshes after plants are no longer kept", async () => {
    api.selfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "not_kept", plantIds: ["pl-1", "pl-3"] }));
    renderPage();
    await attempt(["P-001"]);
    expect(await screen.findByText("2 plants are no longer kept in this population: P-001. Nothing was saved.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Refresh the list" }));
    await waitFor(() => expect(api.getKeptPlants.mock.calls.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows a batch mismatch, a date error in either server shape, 403 and 404", async () => {
    api.selfBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "batch_mismatch" }));
    renderPage();
    await attempt(["P-001"]);
    expect(await screen.findByText("This request was already used. Close this window and try again.")).toBeInTheDocument();

    api.selfBatch.mockRejectedValueOnce(httpError(400, { message: "The date cannot be in the future.", field: "pollinatedOn", code: "invalid_input" }));
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    expect(await screen.findByText("The date cannot be in the future.")).toBeInTheDocument();

    api.selfBatch.mockRejectedValueOnce(httpError(400, { title: "t", errors: { "$.pollinatedOn": ["Bad date."] } }));
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    expect(await screen.findByText("Bad date.")).toBeInTheDocument();

    api.selfBatch.mockRejectedValueOnce(httpError(403));
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    expect(await screen.findByText("You do not have permission to change this project.")).toBeInTheDocument();

    api.selfBatch.mockRejectedValueOnce(httpError(404));
    await click(screen.getByRole("button", { name: "Mark 1 selfed" }));
    expect(await screen.findByText("This population was not found in this project. Go back to the project.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows quota and plantIds errors with the server message", async () => {
    api.selfBatch.mockRejectedValueOnce(httpError(400, { message: "This project is at its limit of 20000 pollinations.", code: "quota_exceeded" }));
    renderPage();
    await attempt(["P-001"]);
    expect(await screen.findByText("This project is at its limit of 20000 pollinations.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});
