import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { localToday } from "../../libs/seeds";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { line, population, trait } from "../../test-utils/pedigreeFixtures.js";
import { decisionOf, rankedItem, rankingResponse } from "../../test-utils/selectionFixtures.js";
import * as api from "../../services/serverCalls.js";
import SelectPlantsPage from "./SelectPlantsPage.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getProjectOverview", "getProjectTraits", "getPopulationRanking", "getKeptPlants", "undoSelfBatch", "crossBatch", "crossPreview", "getFatherCandidates",
  ])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
};
const renderPage = (route = "/app/projects/p1/populations/10/select?mode=crossed") =>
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

const kept = (n, over = {}) => ({ plantId: `pl-${n}`, tag: `P-${String(n).padStart(3, "0")}`, note: null, decidedAt: "2026-11-20T10:00:00Z", selfedCount: 0, crossedAsMotherCount: 0, crossedAsFatherCount: 0, lotCount: 0, seedCount: 0, sownCount: 0, ...over });
const keptPage = (items, over = {}) => ({ items, page: 1, pageSize: 50, totalCount: items.length, ...over });
const candidate = (n, over = {}) => ({ plantId: `pl-${n}`, tag: `P-${String(n).padStart(3, "0")}`, populationId: 10, populationName: "Spring 2026", lineName: "Roma-A", label: "F3", note: null, crossedAsFatherCount: 0, ...over });
const candidates = (items, over = {}) => ({ items, totalCount: items.length, page: 1, pageSize: 25, totalPages: 1, ...over });
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const tick = async (tag) => click(await screen.findByRole("checkbox", { name: `Tick ${tag}` }));
const bar = () => screen.getByRole("region", { name: "Mark crossed actions" });
const created = (n = 1, over = {}) => ({ batchId: "batch-1", replayed: false, pollinations: Array.from({ length: n }, (_, i) => ({ id: i + 1 })), ...over });
const newLine = { lineName: "Roma-A", startsNewLine: true, kind: "F", generation: 1, label: "F1" };
const sameLine = { lineName: "Roma-A", startsNewLine: false, kind: "F", generation: 4, label: "F4" };

// Opens the picker, picks P-009 and uses it.
const pickFather = async (tag = "P-009") => {
  await click(await screen.findByRole("button", { name: "Choose father" }));
  await click(await screen.findByRole("radio", { name: tag }));
  await click(screen.getByRole("button", { name: `Use ${tag}` }));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
};
const openSheet = async () => click(within(bar()).getByRole("button", { name: "Record crosses" }));

beforeEach(() => {
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
  setViewport(1280);
  api.getProjectOverview.mockResolvedValue({
    projectHeaders: { project_name: "Heirloom" },
    lines: [line({ populations: [population({ id: 10, name: "Spring 2026 · North field" }), population({ id: 11, name: "Fall 2026" })] })],
  });
  api.getProjectTraits.mockResolvedValue([trait({ id: 1, unit: "g" })]);
  api.getPopulationRanking.mockResolvedValue(rankingResponse([rankedItem(1, { decision: decisionOf("keep") }), rankedItem(2)]));
  api.getKeptPlants.mockResolvedValue(keptPage([kept(1), kept(2, { crossedAsMotherCount: 2, crossedAsFatherCount: 3, selfedCount: 1 }), kept(3)]));
  api.getFatherCandidates.mockResolvedValue(candidates([candidate(9, { crossedAsFatherCount: 3 }), candidate(8, { populationId: 11, populationName: "Fall 2026" })]));
  api.crossPreview.mockResolvedValue({ items: [] });
});

describe("Mark crossed entry", () => {
  it("opens from the header, sets the title and returns focus to the button", async () => {
    renderPage("/app/projects/p1/populations/10/select");
    await click(await screen.findByRole("button", { name: "Mark crossed" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Mark crossed" })).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("?mode=crossed");
    expect(document.title).toContain("Mark crossed");
    await click(screen.getByRole("button", { name: "Back to Select" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Mark crossed" })).toHaveFocus());
    expect(screen.getByTestId("where")).not.toHaveTextContent("mode=");
  });

  it("hides the button when nobody is kept", async () => {
    api.getPopulationRanking.mockResolvedValue(rankingResponse([rankedItem(1), rankedItem(2)]));
    renderPage("/app/projects/p1/populations/10/select");
    await screen.findByRole("button", { name: /Suggest best plants/ });
    expect(screen.queryByRole("button", { name: "Mark crossed" })).not.toBeInTheDocument();
  });
});

describe("Mark crossed list", () => {
  it("lists mothers with crossing chips, and ticks before a father with the bar blocked", async () => {
    renderPage();
    expect(await screen.findByText("Choose the father")).toBeInTheDocument();
    expect(screen.getByText("Showing 1 to 3 of 3")).toBeInTheDocument();
    expect(screen.getAllByText("Not crossed yet")).toHaveLength(2);
    expect(screen.getAllByText("Not selfed yet")).toHaveLength(2);
    expect(screen.getByRole("link", { name: /P-002: Crossed · 2 times/ })).toHaveAttribute("href", "/app/projects/p1/inventory?plantId=pl-2");
    expect(screen.getByText("Also used as father 3 times")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tick all (3)" })).toBeDisabled();
    await tick("P-001");
    expect(within(bar()).getByText("Choose a father")).toBeInTheDocument();
    expect(within(bar()).getByText("Choose a father to continue.")).toBeInTheDocument();
    expect(within(bar()).getByRole("button", { name: "Record crosses" })).toBeDisabled();
  });

  it("disables the father's own row and leaves him out of Tick all", async () => {
    api.getFatherCandidates.mockResolvedValue(candidates([candidate(3)]));
    renderPage();
    await pickFather("P-003");
    expect(screen.getByText("Father chosen: P-003.")).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: "Tick P-003" })).toBeDisabled();
    expect(screen.getByText("This is the father")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Change father P-003" })).toHaveFocus());
    await click(screen.getByRole("button", { name: "Tick all (2)" }));
    expect(screen.getByRole("checkbox", { name: "Tick P-001" })).toBeChecked();
    expect(within(bar()).getByText("× P-003")).toBeInTheDocument();
  });

  it("shows the loading, empty, one-kept-plant and error states", async () => {
    api.getKeptPlants.mockReturnValue(new Promise(() => {}));
    const first = renderPage();
    expect(await screen.findByRole("status", { name: "Loading kept plants" })).toBeInTheDocument();
    first.unmount();

    api.getKeptPlants.mockResolvedValue(keptPage([]));
    const second = renderPage();
    expect(await screen.findByRole("heading", { name: "No kept plants yet" })).toBeInTheDocument();
    second.unmount();

    api.getKeptPlants.mockResolvedValue(keptPage([kept(1)]));
    api.getFatherCandidates.mockResolvedValue(candidates([candidate(1)]));
    const third = renderPage();
    expect(await screen.findByRole("heading", { name: "Only one kept plant" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Back to Select" })).toHaveLength(2);
    third.unmount();

    api.getKeptPlants.mockRejectedValueOnce(httpError(500)).mockResolvedValue(keptPage([kept(1), kept(2)]));
    renderPage();
    expect(await screen.findByText("Could not load the kept plants. Check your connection and try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("P-001")).toBeInTheDocument();
  });

  it("shows a card per mother on a phone", async () => {
    setViewport(390);
    api.getKeptPlants.mockResolvedValue(keptPage([kept(1), kept(2, { crossedAsMotherCount: 1 })], { totalCount: 30, pageSize: 25 }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "P-001" })).toBeInTheDocument();
    expect(api.getKeptPlants).toHaveBeenCalledWith("u1", "p1", 10, { page: 1, pageSize: 25 });
    expect(screen.getByText("Crossed · 1 time")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show 25 more (28 left)" })).toBeInTheDocument();
  });
});

describe("The father picker", () => {
  it("lists candidates, filters by population and search, and blocks ticked mothers", async () => {
    renderPage();
    await tick("P-001");
    await click(await screen.findByRole("button", { name: "Choose father" }));
    const dialog = await screen.findByRole("dialog", { name: "Choose the father" });
    expect(await within(dialog).findByRole("radio", { name: "P-009" })).toBeInTheDocument();
    expect(within(dialog).getByText("Father in 3 crosses")).toBeInTheDocument();
    expect(api.getFatherCandidates).toHaveBeenCalledWith("u1", "p1", { q: undefined, populationId: undefined, page: 1, pageSize: 25 });
    await click(within(dialog).getByRole("button", { name: "Roma-A · F3 · Fall 2026" }));
    await waitFor(() => expect(api.getFatherCandidates).toHaveBeenCalledWith("u1", "p1", expect.objectContaining({ populationId: 11 })));
    expect(within(dialog).getByRole("button", { name: "Roma-A · F3 · Fall 2026" })).toHaveAttribute("aria-pressed", "true");
    await act(async () => userEvent.type(within(dialog).getByLabelText("Find a father"), "P-00"));
    await waitFor(() => expect(api.getFatherCandidates).toHaveBeenCalledWith("u1", "p1", expect.objectContaining({ q: "P-00" })));
  });

  it("disables a candidate who is ticked as a mother", async () => {
    api.getFatherCandidates.mockResolvedValue(candidates([candidate(1), candidate(9)]));
    renderPage();
    await tick("P-001");
    await click(await screen.findByRole("button", { name: "Choose father" }));
    expect(await screen.findByRole("radio", { name: "P-001" })).toBeDisabled();
    expect(screen.getByText("Ticked as mother")).toBeInTheDocument();
  });

  it("shows more, the no-match and no-candidate states, and a load error", async () => {
    api.getFatherCandidates.mockResolvedValue(candidates([candidate(9)], { totalCount: 40 }));
    renderPage();
    await click(await screen.findByRole("button", { name: "Choose father" }));
    expect(await screen.findByText("Showing 1 of 40")).toBeInTheDocument();
    api.getFatherCandidates.mockResolvedValue(candidates([candidate(7)], { totalCount: 40, page: 2 }));
    await click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByRole("radio", { name: "P-007" })).toBeInTheDocument();
    expect(api.getFatherCandidates).toHaveBeenLastCalledWith("u1", "p1", expect.objectContaining({ page: 2 }));

    api.getFatherCandidates.mockResolvedValue(candidates([]));
    await click(screen.getByRole("button", { name: "Roma-A · F3 · Fall 2026" }));
    expect(await screen.findByText("No kept plant matches. Clear the search or pick another population.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("No kept plants in this project yet. Mark plants Keep on the Select page first.")).toBeInTheDocument();

    api.getFatherCandidates.mockRejectedValueOnce(httpError(429)).mockResolvedValue(candidates([candidate(9)]));
    await click(screen.getByRole("button", { name: "Roma-A · F3 · Fall 2026" }));
    expect(await screen.findByText("You are going a bit fast. Wait a moment, then try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("radio", { name: "P-009" })).toBeInTheDocument();
  });

  it("tells populations apart by line, label and name", async () => {
    renderPage();
    await click(await screen.findByRole("button", { name: "Choose father" }));
    expect(await screen.findByRole("button", { name: "Roma-A · F3 · Spring 2026 · North field" })).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps the chosen father selected when reopened", async () => {
    renderPage();
    await pickFather();
    await click(await screen.findByRole("button", { name: "Change father P-009" }));
    expect(await screen.findByRole("radio", { name: "P-009" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Use P-009" })).toBeEnabled();
  });
});

describe("The Mark crossed sheet", () => {
  const ready = async (tags = ["P-001", "P-003"]) => {
    for (const t of tags) await tick(t);
    await pickFather();
    await openSheet();
    return screen.findByRole("dialog", { name: new RegExp(`^Cross ${tags.length === 1 ? "1 mother" : `${tags.length} mothers`} with P-009$`) });
  };

  it("opens with the explanation, grouped Becomes, today's date and the switch off", async () => {
    api.crossPreview.mockResolvedValue({
      items: [
        { motherPlantId: "pl-1", fatherPlantId: "pl-9", direction: "forward", becomes: newLine },
        { motherPlantId: "pl-3", fatherPlantId: "pl-9", direction: "forward", becomes: newLine },
        { motherPlantId: "pl-3", fatherPlantId: "pl-9", direction: "reverse", becomes: sameLine },
      ],
    });
    renderPage();
    const dialog = await ready();
    expect(within(dialog).getByText(/One pollination for each mother/)).toBeInTheDocument();
    expect(await within(dialog).findByText("New lines, F1")).toBeInTheDocument();
    expect(within(dialog).getByText("· 2 crosses")).toBeInTheDocument();
    expect(within(dialog).getByText("F4 in Roma-A (reverse)")).toBeInTheDocument();
    expect(within(dialog).getByText("Final lines and generations are set when you sow.")).toBeInTheDocument();
    expect(api.crossPreview).toHaveBeenCalledWith("u1", "p1", { fatherPlantId: "pl-9", motherPlantIds: ["pl-1", "pl-3"], alsoReverse: false });
    expect(within(dialog).getByLabelText("Pollination date")).toHaveValue(localToday());
    expect(within(dialog).getByRole("checkbox", { name: "Also record the reverse" })).not.toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Record 2 crosses" })).toBeEnabled();
  });

  it("caps the Becomes list at 8 groups and says how many more", async () => {
    const items = Array.from({ length: 9 }, (_, i) => ({ direction: "forward", becomes: { ...sameLine, lineName: `Line ${i}` } }));
    api.crossPreview.mockResolvedValue({ items });
    renderPage();
    const dialog = await ready();
    expect(await within(dialog).findByText("F4 in Line 7")).toBeInTheDocument();
    expect(within(dialog).queryByText("F4 in Line 8")).not.toBeInTheDocument();
    expect(within(dialog).getByText("+1 more")).toBeInTheDocument();
  });

  it("lowers the father's cross count again after Undo", async () => {
    api.crossBatch.mockResolvedValue(created(1));
    api.undoSelfBatch.mockResolvedValue(undefined);
    renderPage();
    const dialog = await ready(["P-001"]);
    await click(within(dialog).getByRole("button", { name: "Record 1 cross" }));
    expect(await screen.findByText("Father in 4 crosses")).toBeInTheDocument();
    await click(await screen.findByRole("button", { name: "Undo" }, { timeout: 5000 }));
    expect(await screen.findByText("Father in 3 crosses")).toBeInTheDocument();
  });

  it("reloads the preview and doubles the rows with the reverse switch", async () => {
    renderPage();
    const dialog = await ready();
    await click(within(dialog).getByRole("checkbox", { name: "Also record the reverse" }));
    expect(within(dialog).getByRole("button", { name: "Record 4 crosses" })).toBeInTheDocument();
    await waitFor(() => expect(api.crossPreview).toHaveBeenLastCalledWith("u1", "p1", expect.objectContaining({ alsoReverse: true })));
  });

  it("does not block recording when the preview fails, and retries it", async () => {
    api.crossPreview.mockRejectedValueOnce(httpError(500)).mockResolvedValue({ items: [{ direction: "forward", becomes: newLine }] });
    renderPage();
    const dialog = await ready(["P-001"]);
    expect(await within(dialog).findByText("Could not work out what these become. You can still record.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Record 1 cross" })).toBeEnabled();
    await click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText("New line, F1")).toBeInTheDocument();
  });

  it("sends the exact body and, on success, keeps the father and offers Undo", async () => {
    api.crossBatch.mockResolvedValue(created(2));
    renderPage();
    const dialog = await ready();
    await click(within(dialog).getByRole("button", { name: "Record 2 crosses" }));
    await waitFor(() => expect(api.crossBatch).toHaveBeenCalledTimes(1));
    expect(api.crossBatch).toHaveBeenCalledWith("u1", "p1", {
      fatherPlantId: "pl-9",
      motherPlantIds: ["pl-1", "pl-3"],
      alsoReverse: false,
      pollinatedOn: localToday(),
      clientBatchId: expect.any(String),
      allowRepeat: false,
      expectKeepInPopulationId: 10,
    });
    expect(await screen.findByText(/^Recorded 2 crosses on /)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const successAlert = screen.getByText(/2 crosses recorded with father/).closest(".MuiAlert-message");
    expect(successAlert).toHaveTextContent("2 crosses recorded with father P-009. Add the seed count in Inventory after harvest.");
    expect(screen.getByText("P-009", { selector: "span" })).toHaveStyle({ whiteSpace: "nowrap" });
    expect(screen.getByRole("link", { name: "Open Inventory" })).toHaveAttribute("href", "/app/projects/p1/inventory?status=notHarvested");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Mark crossed actions" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change father P-009" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1, name: "Mark crossed" })).toHaveFocus());
  });

  it("undoes through the toast and re-ticks the mothers", async () => {
    api.crossBatch.mockResolvedValue(created(1));
    api.undoSelfBatch.mockResolvedValue(undefined);
    renderPage();
    const dialog = await ready(["P-001"]);
    await click(within(dialog).getByRole("button", { name: "Record 1 cross" }));
    await click(await screen.findByRole("button", { name: "Undo" }, { timeout: 5000 }));
    expect(api.undoSelfBatch).toHaveBeenCalledWith("u1", "p1", "batch-1");
    expect(await screen.findByText("Undone. 1 pollination was removed.")).toBeInTheDocument();
    expect(await screen.findByRole("checkbox", { name: "Tick P-001" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Change father P-009" })).toBeInTheDocument();
  });

  it("blocks a future date without a request", async () => {
    renderPage();
    const dialog = await ready(["P-001"]);
    fireEvent.change(within(dialog).getByLabelText("Pollination date"), { target: { value: "2999-01-01" } });
    await click(within(dialog).getByRole("button", { name: "Record 1 cross" }));
    expect(await within(dialog).findByText("Pick a date that is not in the future.")).toBeInTheDocument();
    expect(api.crossBatch).not.toHaveBeenCalled();
  });
});

describe("Mark crossed errors in the sheet", () => {
  const attempt = async (tags = ["P-001", "P-003"]) => {
    for (const t of tags) await tick(t);
    await pickFather();
    await openSheet();
    const dialog = await screen.findByRole("dialog");
    await click(await within(dialog).findByRole("button", { name: /^Record \d+ cross/ }));
    return dialog;
  };
  const pair = (mother, motherTag, over = {}) => ({ motherPlantId: mother, motherTag, fatherPlantId: "pl-9", fatherTag: "P-009", lastPollinatedOn: "2026-12-03", times: 2, ...over });

  it("warns about a repeat, then Record again resends the same id with allowRepeat", async () => {
    api.crossBatch.mockRejectedValueOnce(httpError(409, { message: "1 cross was already recorded.", code: "already_crossed", field: "motherPlantIds", pairs: [pair("pl-3", "P-003")] })).mockResolvedValue(created(2));
    renderPage();
    const dialog = await attempt();
    expect(await within(dialog).findByText("P-003 × P-009 was already crossed on 3 Dec.")).toBeInTheDocument();
    expect(within(dialog).getByRole("alert")).toHaveFocus();
    await click(within(dialog).getByRole("button", { name: "Record again" }));
    await waitFor(() => expect(api.crossBatch).toHaveBeenCalledTimes(2));
    expect(api.crossBatch.mock.calls[1][2]).toMatchObject({ allowRepeat: true, motherPlantIds: ["pl-1", "pl-3"] });
    expect(api.crossBatch.mock.calls[1][2].clientBatchId).toBe(api.crossBatch.mock.calls[0][2].clientBatchId);
  });

  it("lists several repeated pairs and leaves them out", async () => {
    api.crossBatch.mockRejectedValueOnce(httpError(409, { message: "5 crosses were already recorded.", code: "already_crossed", pairs: [pair("pl-1", "P-001"), pair("pl-3", "P-003")] }));
    renderPage();
    const dialog = await attempt();
    expect(await within(dialog).findByText("5 pairs were already crossed. Nothing was saved.")).toBeInTheDocument();
    expect(within(dialog).getByText("P-001 × P-009 · last 3 Dec · 2 times")).toBeInTheDocument();
    expect(within(dialog).getByText("and 2 more")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Leave them out" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("region", { name: "Mark crossed actions" })).not.toBeInTheDocument();
  });

  it("turns the reverse switch off when only a reverse pair repeats", async () => {
    api.crossBatch.mockRejectedValueOnce(httpError(409, { message: "1 cross was already recorded.", code: "already_crossed", pairs: [{ ...pair("pl-9", "P-009"), fatherPlantId: "pl-1", fatherTag: "P-001" }] }));
    renderPage();
    for (const t of ["P-001"]) await tick(t);
    await pickFather();
    await openSheet();
    const dialog = await screen.findByRole("dialog");
    await click(within(dialog).getByRole("checkbox", { name: "Also record the reverse" }));
    await click(within(dialog).getByRole("button", { name: "Record 2 crosses" }));
    await click(await within(dialog).findByRole("button", { name: "Leave them out" }));
    expect(await within(dialog).findByText("Reverse crosses were left out.")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: "Also record the reverse" })).not.toBeChecked();
  });

  it("explains a self cross, a missing plant and a rate limit", async () => {
    api.crossBatch
      .mockRejectedValueOnce(httpError(400, { message: "m", code: "self_cross", plantIds: ["pl-1"] }))
      .mockRejectedValueOnce(httpError(400, { message: "m", code: "parent_not_found" }))
      .mockRejectedValueOnce(httpError(429));
    renderPage();
    const dialog = await attempt();
    expect(await within(dialog).findByText("A plant cannot be crossed with itself. Use Mark selfed for that.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Untick it" })).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Record 2 crosses" }));
    expect(await within(dialog).findByText("A plant in this cross was not found. Refresh the list and try again.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Record 2 crosses" }));
    expect(await within(dialog).findByText("Too many saves in a minute. Nothing was changed.")).toBeInTheDocument();
  });

  it("clears the father and reopens the picker when he is no longer kept", async () => {
    api.crossBatch.mockRejectedValueOnce(httpError(409, { message: "m", code: "not_kept", field: "fatherPlantId", plantIds: ["pl-9"] }));
    renderPage();
    const dialog = await attempt();
    expect(await within(dialog).findByText("P-009 is no longer kept, so it cannot be the father. Nothing was saved.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Choose another father" }));
    expect(await screen.findByRole("dialog", { name: "Choose the father" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Change father P-009" })).not.toBeInTheDocument();
  });

  it("refreshes after mothers are no longer kept and shows quota and batch errors", async () => {
    api.crossBatch
      .mockRejectedValueOnce(httpError(409, { message: "m", code: "not_kept", field: "motherPlantIds", plantIds: ["pl-3"] }))
      .mockRejectedValueOnce(httpError(400, { message: "Your plan allows 10 more crosses.", code: "quota_exceeded" }))
      .mockRejectedValueOnce(httpError(409, { message: "m", code: "batch_mismatch" }));
    renderPage();
    const dialog = await attempt();
    expect(await within(dialog).findByText("1 plant is no longer kept in this population: P-003. Nothing was saved.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Refresh the list" }));
    await click(await within(dialog).findByRole("button", { name: "Record 1 cross" }));
    expect(await within(dialog).findByText("Your plan allows 10 more crosses.")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Record 1 cross" }));
    expect(await within(dialog).findByText("This request was already used. Close this window and try again.")).toBeInTheDocument();
  });
});
