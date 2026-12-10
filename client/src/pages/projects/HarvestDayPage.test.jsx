import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { localToday } from "../../libs/seeds";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls.js";
import HarvestDayPage from "./HarvestDayPage.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getSeedLots", "getSeedLot", "setSeedCounts", "getFields", "getSowingPreview", "sow",
  ])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
};
const renderPage = () =>
  renderWithProviders(
    <>
      <Routes>
        <Route path="/app/projects/:projectId/inventory/harvest-day" element={<HarvestDayPage />} />
        <Route path="/app/projects/:projectId/inventory" element={<p>Inventory page</p>} />
      </Routes>
      <Where />
    </>,
    { authValue, route: "/app/projects/p1/inventory/harvest-day" }
  );

const becomes = { lineName: "RA", startsNewLine: false, kind: "self", generation: 2, label: "RA-S2" };
const base = (n, over = {}) => ({
  pollinationId: n, lotId: n, projectId: "p1",
  mother: { plantId: `pl-${n}`, tag: `RA-00${n}`, removed: false }, father: { plantId: `pl-${n}`, tag: `RA-00${n}`, removed: false },
  isSelf: true, pollinatedOn: "2026-05-12", harvestedOn: "2026-08-03", seedCount: null, sownCount: 0, remaining: null, status: "countLater",
  storage: null, note: null, canDelete: true, version: 3, pollinationVersion: 1, becomes, createdAt: "2026-05-12T10:00:00Z", ...over,
});
const lot = (n, over = {}) => base(n, over);
const noLot = (n, over = {}) => base(n, { lotId: null, harvestedOn: null, status: "notHarvested", version: null, ...over });
const counted = (n, count, over = {}) => base(n, { seedCount: count, remaining: count, status: "hasSeed", ...over });
const page = (items, over = {}) => ({ items, totalCount: items.length, page: 1, pageSize: 200, totalPages: 1, ...over });
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const field = (tag) => screen.findByRole("textbox", { name: `Seeds counted for ${tag}` });
const typeIn = async (tag, text) => {
  const el = await field(tag);
  // The page puts focus on the first empty field once the rows are in; let it settle before typing.
  await waitFor(() => expect(document.activeElement.tagName).toBe("INPUT"));
  await act(async () => { userEvent.clear(el); if (text) userEvent.type(el, text); });
};
const saveButton = (name = /^Save \d+ counts?$/) => screen.getByRole("button", { name });

let uncounted;
const setup = (rows = [lot(1), lot(2), noLot(3)]) => {
  uncounted = rows;
  api.getSeedLots.mockImplementation(async (u, p, params) => {
    if (params.status === "toCount") return page(uncounted);
    return page([]);
  });
};

beforeEach(() => {
  jest.resetAllMocks();
  window.sessionStorage.clear();
  window.scrollTo = jest.fn();
  setViewport(1280);
  setup();
});

describe("Harvest day", () => {
  it("lists the uncounted lots and the not-harvested pollinations with a count chip", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Harvest day" })).toBeInTheDocument();
    expect(await field("RA-001")).toBeInTheDocument();
    expect(screen.getByText("3 to count")).toBeInTheDocument();
    expect(screen.getByText("Not harvested")).toBeInTheDocument();
    expect(api.getSeedLots).toHaveBeenCalledWith("u1", "p1", expect.objectContaining({ status: "toCount", pageSize: 200, sort: "harvest" }));
    expect(screen.getByLabelText("Harvest date")).toHaveValue(localToday());
    expect(screen.getByText("0 of 3 entered")).toBeInTheDocument();
    expect(saveButton(/^Save 0 counts$/)).toBeDisabled();
  });

  it("checks the numbers before sending and says how many rows to fix", async () => {
    renderPage();
    await typeIn("RA-001", "12x");
    await typeIn("RA-002", "-4");
    await click(saveButton(/^Save 2 counts$/));
    expect(await screen.findByText("Fix 2 rows before saving.")).toBeInTheDocument();
    expect(screen.getAllByText("A seed count is a whole number from 0 to 100,000.")).toHaveLength(2);
    expect(await field("RA-001")).toHaveAttribute("aria-invalid", "true");
    expect(await field("RA-001")).toHaveFocus();
    expect(api.setSeedCounts).not.toHaveBeenCalled();
    await typeIn("RA-001", "12");
    expect(screen.getAllByText("A seed count is a whole number from 0 to 100,000.")).toHaveLength(1);
  });

  it("accepts 0 and explains it, and rejects a harvest date before the pollination", async () => {
    renderPage();
    await typeIn("RA-001", "0");
    expect(screen.getByText("0 means this lot has no seed.")).toBeInTheDocument();
    await typeIn("RA-003", "5");
    fireEvent.change(screen.getByLabelText("Harvest date"), { target: { value: "2026-05-01" } });
    await click(saveButton(/^Save 2 counts$/));
    expect(await screen.findByText("The harvest cannot be before the pollination.")).toBeInTheDocument();
    expect(api.setSeedCounts).not.toHaveBeenCalled();
  });

  it("saves lots and pollinations in one request, then shows the toast and the ready-to-sow card", async () => {
    api.setSeedCounts.mockResolvedValue({ items: [counted(1, 120), counted(3, 50, { lotId: 33, version: 1 })] });
    renderPage();
    await typeIn("RA-001", "120");
    await typeIn("RA-003", "50");
    setup([lot(2)]);
    await click(saveButton(/^Save 2 counts$/));
    await waitFor(() => expect(api.setSeedCounts).toHaveBeenCalledTimes(1));
    expect(api.setSeedCounts).toHaveBeenCalledWith("u1", "p1", [
      { lotId: 1, seedCount: 120, version: 3 },
      { pollinationId: 3, seedCount: 50, harvestedOn: localToday() },
    ]);
    expect(await screen.findByText("Saved 2 counts: 170 seeds.")).toBeInTheDocument();
    expect(screen.getByText("Counts saved. 170 seeds are ready to sow.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Counts saved. 170 seeds are ready to sow.").closest("[tabindex='-1']")).toHaveFocus());
    expect(screen.getByRole("button", { name: "Sow these seeds" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Seeds counted for RA-001" })).not.toBeInTheDocument());
    expect(await field("RA-002")).toHaveValue("");
    expect(window.sessionStorage.getItem("harvestDay:p1")).toBeNull();
  });

  it("sends only once when Save is tapped twice", async () => {
    let finish;
    api.setSeedCounts.mockReturnValue(new Promise((r) => { finish = r; }));
    renderPage();
    await typeIn("RA-001", "7");
    const btn = saveButton(/^Save 1 count$/);
    await act(async () => { userEvent.click(btn); userEvent.click(btn); });
    expect(api.setSeedCounts).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(await field("RA-001")).toBeDisabled();
    await act(async () => { finish({ items: [counted(1, 7)] }); });
  });

  it("marks every changed row on a version conflict, drops one that already has the number, and Use latest keeps the typed number", async () => {
    api.setSeedCounts.mockRejectedValueOnce(httpError(409, { message: "Changed.", field: "items[0].version", code: "version_conflict" }));
    renderPage();
    await typeIn("RA-001", "40");
    await typeIn("RA-002", "60");
    // After the refetch lot 1 has a new version, and lot 2 was counted elsewhere with the same number.
    setup([lot(1, { version: 4 }), noLot(3)]);
    api.getSeedLot.mockResolvedValue(counted(2, 60, { version: 5 }));
    await click(saveButton(/^Save 2 counts$/));
    expect(await screen.findByText("1 lot was changed somewhere else. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getByText("Changed elsewhere. Your number was not saved.")).toBeInTheDocument();
    expect(await screen.findByText("1 count was already saved.")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Seeds counted for RA-002" })).not.toBeInTheDocument();
    expect(await field("RA-001")).toHaveValue("40");

    api.setSeedCounts.mockResolvedValue({ items: [counted(1, 40, { version: 5 })] });
    await click(screen.getByRole("button", { name: "Use latest" }));
    await waitFor(() => expect(screen.queryByText("Changed elsewhere. Your number was not saved.")).not.toBeInTheDocument());
    await click(saveButton(/^Save 1 count$/));
    await waitFor(() => expect(api.setSeedCounts).toHaveBeenLastCalledWith("u1", "p1", [{ lotId: 1, seedCount: 40, version: 4 }]));
  });

  it("treats already_harvested on a pollination like a conflict", async () => {
    api.setSeedCounts.mockRejectedValueOnce(httpError(409, { message: "This pollination already has a lot.", field: "items[0].pollinationId", code: "already_harvested" }));
    renderPage();
    await typeIn("RA-003", "25");
    setup([lot(2), lot(3, { pollinationId: 3, lotId: 33, version: 1 })]);
    await click(saveButton(/^Save 1 count$/));
    expect(await screen.findByText("1 lot was changed somewhere else. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Use latest" })).toBeInTheDocument();
    expect(await field("RA-003")).toHaveValue("25");
  });

  it("marks a lot that was removed elsewhere and keeps everything typed", async () => {
    api.setSeedCounts.mockRejectedValue(httpError(404, { message: "Not found.", field: "items[1].lotId", code: "lot_not_found" }));
    renderPage();
    await typeIn("RA-001", "10");
    await typeIn("RA-002", "20");
    await click(saveButton(/^Save 2 counts$/));
    expect(await screen.findByText("1 lot was removed elsewhere. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getByText("This lot was removed elsewhere.")).toBeInTheDocument();
    expect(await field("RA-002")).toBeDisabled();
    expect(await field("RA-001")).toHaveValue("10");
  });

  it("marks a removed lot or pollination named by a 400 and refetches", async () => {
    api.setSeedCounts.mockRejectedValue(httpError(400, { message: "Not found.", field: "items[1].pollinationId", code: "pollination_not_found" }));
    renderPage();
    await typeIn("RA-001", "10");
    await typeIn("RA-003", "20");
    const calls = api.getSeedLots.mock.calls.length;
    await click(saveButton(/^Save 2 counts$/));
    expect(await screen.findByText("1 lot was removed elsewhere. Nothing was saved.")).toBeInTheDocument();
    await waitFor(() => expect(api.getSeedLots.mock.calls.length).toBeGreaterThan(calls));
  });

  it("shows the server text under the row it names for a 400", async () => {
    api.setSeedCounts.mockRejectedValue(httpError(400, { title: "x", errors: { "Items[1].SeedCount": ["Too many seeds for one lot."] } }));
    renderPage();
    await typeIn("RA-001", "10");
    await typeIn("RA-002", "20");
    await click(saveButton(/^Save 2 counts$/));
    expect(await screen.findByText("Too many seeds for one lot.")).toBeInTheDocument();
    expect(await field("RA-002")).toHaveAttribute("aria-invalid", "true");
  });

  it("explains 429, network and 403 failures and keeps the typed numbers", async () => {
    api.setSeedCounts.mockRejectedValueOnce(httpError(429, {}));
    renderPage();
    await typeIn("RA-001", "10");
    await click(saveButton(/^Save 1 count$/));
    expect(await screen.findByText("Too many requests. Wait a few seconds, then try again. Nothing was saved.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled(), { timeout: 8000 });

    api.setSeedCounts.mockRejectedValueOnce(new Error("Network Error"));
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Could not save. Check your connection and try again. Nothing was saved.")).toBeInTheDocument();
    expect(await field("RA-001")).toHaveValue("10");

    api.setSeedCounts.mockRejectedValueOnce(httpError(403, {}));
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You do not have permission to change this project.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("moves between fields with Enter and the arrow keys", async () => {
    renderPage();
    const first = await field("RA-001");
    await act(async () => { first.focus(); });
    fireEvent.keyDown(first, { key: "Enter" });
    expect(await field("RA-002")).toHaveFocus();
    fireEvent.keyDown(await field("RA-002"), { key: "ArrowDown" });
    expect(await field("RA-003")).toHaveFocus();
    fireEvent.keyDown(await field("RA-003"), { key: "Enter", shiftKey: true });
    expect(await field("RA-002")).toHaveFocus();
  });

  it("keeps a draft, restores it on return, and asks before leaving with unsaved counts", async () => {
    const first = renderPage();
    await typeIn("RA-001", "33");
    await waitFor(() => expect(JSON.parse(window.sessionStorage.getItem("harvestDay:p1"))).toEqual({ l1: "33" }));
    await click(screen.getByRole("button", { name: "Back to Inventory" }));
    expect(await screen.findByRole("dialog", { name: "Leave without saving?" })).toHaveTextContent("You entered 1 count that is not saved.");
    await click(screen.getByRole("button", { name: "Keep counting" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByTestId("where")).toHaveTextContent("/harvest-day");
    await click(screen.getByRole("button", { name: "Back to Inventory" }));
    await click(await screen.findByRole("button", { name: "Leave" }));
    expect(await screen.findByText("Inventory page")).toBeInTheDocument();
    expect(window.sessionStorage.getItem("harvestDay:p1")).not.toBeNull();
    first.unmount();

    renderPage();
    expect(await screen.findByText("Your unsaved counts were restored.")).toBeInTheDocument();
    expect(await field("RA-001")).toHaveValue("33");
    expect(screen.getByText("1 of 3 entered")).toBeInTheDocument();
    await typeIn("RA-002", "4");
    expect(screen.queryByText("Your unsaved counts were restored.")).not.toBeInTheDocument();
  });

  it("leaves at once when nothing was typed", async () => {
    renderPage();
    await field("RA-001");
    await click(screen.getByRole("button", { name: "Back to Inventory" }));
    expect(await screen.findByText("Inventory page")).toBeInTheDocument();
  });

  it("arms the browser's leave warning only while counts are unsaved", async () => {
    renderPage();
    await typeIn("RA-001", "1");
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await typeIn("RA-001", "");
    const calm = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(calm);
    expect(calm.defaultPrevented).toBe(false);
  });

  it("notes when more than 200 rows are waiting", async () => {
    api.getSeedLots.mockImplementation(async () => page([lot(1)], { totalCount: 340 }));
    renderPage();
    expect(await screen.findByText("Showing the first 1 of 340. Save these and the rest appear.")).toBeInTheDocument();
  });

  it("shows Nothing to count with Sow seed and Back when seed is ready", async () => {
    api.getSeedLots.mockImplementation(async (u, p, params) => {
      if (params.status === "toCount") return page([]);
      if (params.status === "hasSeed") return page([counted(1, 5)], { totalCount: 1 });
      return page([counted(1, 5)], { totalCount: 4 });
    });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Nothing to count" })).toBeInTheDocument();
    expect(screen.getByText("Every harvest has a seed count.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sow seed" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Inventory" })).toBeInTheDocument();
  });

  it("hides Sow seed when nothing can be sown, and shows No seed yet for a project without pollinations", async () => {
    api.getSeedLots.mockImplementation(async () => page([], { totalCount: 0 }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "No seed yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Lines & populations" })).toHaveAttribute("href", "/app/projects/p1/lines");
    expect(screen.queryByRole("button", { name: "Sow seed" })).not.toBeInTheDocument();
  });

  it("shows loading, then a load error with Try again, and no retry for 403", async () => {
    api.getSeedLots.mockRejectedValueOnce(httpError(500, {}));
    renderPage();
    expect(screen.getByRole("status", { name: "Loading harvest day" })).toBeInTheDocument();
    expect(await screen.findByText("Could not load your seed lots. Check your connection and try again.")).toBeInTheDocument();
    setup();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await field("RA-001")).toBeInTheDocument();
  });

  it("shows the permission message without a retry for 403", async () => {
    api.getSeedLots.mockRejectedValue(httpError(403, {}));
    renderPage();
    expect(await screen.findByText("You do not have permission to see this project's seed.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("lays rows out as cards on a phone with a visible label", async () => {
    setViewport(390);
    renderPage();
    expect(await screen.findAllByLabelText("Seeds counted")).toHaveLength(3);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    const cards = screen.getAllByRole("listitem");
    expect(within(cards[2]).getByText(/Pollinated 12 May · Not harvested/)).toBeInTheDocument();
  });

  it("opens the Sow sheet from the saved card with the counted lots", async () => {
    api.setSeedCounts.mockResolvedValue({ items: [counted(1, 120)] });
    api.getFields.mockResolvedValue({ items: [] });
    renderPage();
    await typeIn("RA-001", "120");
    setup([lot(2)]);
    await click(saveButton(/^Save 1 count$/));
    await click(await screen.findByRole("button", { name: "Sow these seeds" }));
    expect(await screen.findByRole("heading", { name: "Sow seed" })).toBeInTheDocument();
    api.getSeedLots.mockResolvedValue(page([counted(1, 120)]));
  });
});
