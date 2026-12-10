import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls.js";
import InventorySection from "./InventorySection.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getSeedLots", "getSeedLot", "addSeedLot", "updateSeedLot", "deleteSeedLot", "updatePollination", "deletePollination",
    "getFields", "getSowingPreview", "sow", "getSowing", "undoSowing", "getLotSowings",
  ])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
};
const renderPage = (state) =>
  renderWithProviders(
    <>
      <Routes>
        <Route path="/app/projects/:projectId/inventory" element={<InventorySection />} />
        <Route path="/app/projects/:projectId/inventory/harvest-day" element={<p>Harvest day page</p>} />
        <Route path="/app/projects/:projectId/lines" element={<p>Lines page</p>} />
      </Routes>
      <Where />
    </>,
    { authValue, route: state ? { pathname: "/app/projects/p1/inventory", state } : "/app/projects/p1/inventory" }
  );

const becomes = { lineName: "RA", startsNewLine: false, kind: "self", generation: 3, label: "RA-S3" };
const row = (n, over = {}) => ({
  pollinationId: n, lotId: n, projectId: "p1",
  mother: { plantId: `pl-${n}`, tag: `RA-S2-0${n}`, removed: false }, father: { plantId: `pl-${n}`, tag: `RA-S2-0${n}`, removed: false },
  isSelf: true, pollinatedOn: "2026-05-12", harvestedOn: "2026-08-03", seedCount: 64, sownCount: 0, remaining: 64, status: "hasSeed",
  storage: null, note: null, pollinationNote: null, canDelete: true, version: 3, pollinationVersion: 2, becomes, createdAt: "2026-05-12T10:00:00Z", ...over,
});
const page = (items, over = {}) => ({ items, totalCount: items.length, page: 1, pageSize: 25, totalPages: 1, ...over });
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const sowing = (over = {}) => ({
  id: 9, total: 64, replayed: false, canUndo: true, items: [],
  populations: [{ id: 1, lineId: 5, lineName: "RA", label: "RA-S3", plantCount: 64, firstTag: "RA-S3-001", lastTag: "RA-S3-064" }], ...over,
});

let rows;
let counts;
const setup = ({ list = [row(1)], countLater = 0, notHarvested = 0, strip } = {}) => {
  rows = list;
  counts = { countLater, notHarvested };
  const stripRows = strip ?? list.filter((r) => r.status === "hasSeed");
  api.getSeedLots.mockImplementation(async (u, p, params) => {
    if (params.status === "hasSeed" && params.pageSize === 500) return page(stripRows);
    if (params.status === "hasSeed" && params.pageSize === 200) return page(stripRows);
    if (params.pageSize === 1 && params.status === "countLater") return page([], { totalCount: counts.countLater });
    if (params.pageSize === 1 && params.status === "notHarvested") return page([], { totalCount: counts.notHarvested });
    return page(rows);
  });
};

beforeEach(() => {
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
  setViewport(1280);
  setup();
  api.getFields.mockResolvedValue({ items: [] });
  api.getSowingPreview.mockResolvedValue({
    total: 64, items: [{ lotId: 1, quantity: 64, remaining: 64, remainingAfter: 0, mother: { plantId: "pl-1", tag: "RA-S2-01" }, father: { plantId: "pl-1", tag: "RA-S2-01" } }],
    groups: [{ lineId: 5, lineName: "RA", startsNewLine: false, kind: "self", generation: 3, label: "RA-S3", populationName: "x", action: "creates", existingPlantCount: 0, plantCount: 64, firstTag: "RA-S3-001", lastTag: "RA-S3-064", lotIds: [1] }],
  });
});

const sowFromRow = async () => {
  await click(await screen.findByRole("button", { name: "Sow RA-S2-01" }));
  await click(await screen.findByRole("button", { name: "Next" }));
  await screen.findByRole("heading", { name: "Check before you sow" });
  await screen.findByText("New population");
  await click(screen.getByRole("button", { name: "Sow 64 seeds" }));
};

describe("Inventory: Harvest day banner", () => {
  it("shows the banner with the number of uncounted lots and links to Harvest day", async () => {
    setup({ countLater: 2, notHarvested: 1 });
    renderPage();
    expect(await screen.findByText("3 lots need a seed count.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Harvest day" })).toHaveAttribute("href", "/app/projects/p1/inventory/harvest-day");
  });

  it("says 1 lot for a single one and hides when nothing needs a count", async () => {
    setup({ countLater: 1 });
    const first = renderPage();
    expect(await screen.findByText("1 lot needs a seed count.")).toBeInTheDocument();
    first.unmount();
    setup();
    renderPage();
    await screen.findByRole("button", { name: "Sow RA-S2-01" });
    expect(screen.queryByRole("link", { name: "Open Harvest day" })).not.toBeInTheDocument();
  });

  it("hides the banner when the counts cannot be read", async () => {
    api.getSeedLots.mockImplementation(async (u, p, params) => {
      if (params.pageSize === 500 || params.pageSize === 1) throw httpError(500, {});
      return page([row(1)]);
    });
    renderPage();
    await screen.findByRole("rowheader", { name: /RA-S2-01/ });
    expect(screen.queryByRole("link", { name: "Open Harvest day" })).not.toBeInTheDocument();
  });
});

describe("Inventory: Sow entry points", () => {
  it("shows Sow only on rows that can be sown", async () => {
    setup({ list: [row(1), row(2, { becomes: null }), row(3, { status: "empty", remaining: 0, sownCount: 64 }), row(4, { status: "countLater", seedCount: null, remaining: null })] });
    renderPage();
    await screen.findByRole("button", { name: "Sow RA-S2-01" });
    expect(screen.getAllByRole("button", { name: /^Sow RA/ })).toHaveLength(1);
  });

  it("disables the page-level Sow seed with a reason when no seed is ready", async () => {
    setup({ list: [], strip: [] });
    renderPage();
    const btn = await screen.findByRole("button", { name: "Sow seed" });
    await waitFor(() => expect(btn).toBeDisabled());
    expect(btn).toHaveAccessibleDescription("No seed is ready to sow.");
  });

  it("opens the sheet in pick mode from the page-level button", async () => {
    renderPage();
    const btn = await screen.findByRole("button", { name: "Sow seed" });
    await waitFor(() => expect(btn).toBeEnabled());
    await click(btn);
    expect(await screen.findByRole("checkbox", { name: /RA-S2-01/ })).toBeInTheDocument();
  });

  it("shows the Sow button on a phone card too", async () => {
    setViewport(390);
    renderPage();
    const card = (await screen.findByRole("button", { name: "Sow RA-S2-01" })).closest("li");
    expect(within(card).getByText("Becomes RA-S3")).toBeInTheDocument();
  });
});

describe("Inventory: sow, result card and undo", () => {
  it("sows from a row, shows the toast with Undo and the result card, and undoes at once", async () => {
    api.sow.mockResolvedValue(sowing());
    api.undoSowing.mockResolvedValue(undefined);
    renderPage();
    await sowFromRow();
    expect(await screen.findByText("Sowed 64 seeds into RA-S3, tags RA-S3-001 to RA-S3-064.")).toBeInTheDocument();
    expect(await screen.findByText("Sowing done")).toBeInTheDocument();
    expect(screen.getByText("RA-S3: 64 seedlings, RA-S3-001 to RA-S3-064")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View seedlings" })).toHaveAttribute("href", "/app/projects/p1/lines?line=5");
    expect(api.sow.mock.calls[0][2]).toMatchObject({ items: [{ lotId: 1, quantity: 64 }], startNewLine: false });
    await waitFor(() => expect(api.getSeedLots.mock.calls.length).toBeGreaterThan(6));

    await click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.undoSowing).toHaveBeenCalledWith("u1", "p1", 9));
    expect(await screen.findByText("Undone. 64 seedlings were removed and 64 seeds went back to their lots.")).toBeInTheDocument();
    expect(screen.queryByText("Sowing done")).not.toBeInTheDocument();
  });

  it("dismisses the result card", async () => {
    api.sow.mockResolvedValue(sowing());
    renderPage();
    await sowFromRow();
    await screen.findByText("Sowing done");
    await click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Sowing done")).not.toBeInTheDocument();
  });

  it("has no Undo action when the sowing cannot be undone, and says so for a replay", async () => {
    api.sow.mockResolvedValue(sowing({ canUndo: false, replayed: true }));
    renderPage();
    await sowFromRow();
    expect(await screen.findByText("Already sown. Nothing was added twice.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("shows the server's reason with Open Lines when the toast Undo is blocked", async () => {
    api.sow.mockResolvedValue(sowing());
    api.undoSowing.mockRejectedValue(httpError(409, { message: "This sowing cannot be undone. 3 seedlings already have observations.", code: "undo_blocked" }));
    renderPage();
    await sowFromRow();
    await click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("This sowing cannot be undone. 3 seedlings already have observations.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Open Lines" }));
    expect(await screen.findByText("Lines page")).toBeInTheDocument();
  });

  it.each([
    [httpError(404, {}), "Nothing to undo. It was already removed."],
    [httpError(429, {}), "Too many requests. Wait a few seconds, then try again."],
    [new Error("Network Error"), "Could not undo. Nothing was changed. Try again from the lot's sowing history."],
  ])("explains an undo failure from the toast (%#)", async (err, text) => {
    api.sow.mockResolvedValue(sowing());
    api.undoSowing.mockRejectedValue(err);
    renderPage();
    await sowFromRow();
    await click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it("asks first when Undo sowing is used on the result card", async () => {
    api.sow.mockResolvedValue(sowing());
    api.getSowing.mockResolvedValue(sowing({ items: [{ lotId: 1 }] }));
    api.undoSowing.mockResolvedValue(undefined);
    renderPage();
    await sowFromRow();
    await click(await screen.findByRole("button", { name: "Undo sowing" }));
    expect(await screen.findByRole("dialog", { name: "Undo this sowing?" })).toBeInTheDocument();
    expect(api.undoSowing).not.toHaveBeenCalled();
    await click(within(screen.getByRole("dialog", { name: "Undo this sowing?" })).getByRole("button", { name: "Undo sowing" }));
    await waitFor(() => expect(api.undoSowing).toHaveBeenCalledWith("u1", "p1", 9));
    await waitFor(() => expect(screen.queryByText("Sowing done")).not.toBeInTheDocument());
  });

  it("shows the result card for a sowing made on Harvest day", async () => {
    renderPage({ sowed: sowing({ id: 12 }) });
    expect(await screen.findByText("Sowing done")).toBeInTheDocument();
    expect(await screen.findByText("Sowed 64 seeds into RA-S3, tags RA-S3-001 to RA-S3-064.")).toBeInTheDocument();
  });

  it("opens the sowing history from the row menu on a lot that was sown", async () => {
    setup({ list: [row(1, { sownCount: 20, remaining: 44 })] });
    api.getLotSowings.mockResolvedValue({ items: [{ sowingId: 9, sownOn: "2027-10-12", quantity: 20, total: 64, populations: ["RA-S3"], createdAt: "2027-10-12T10:00:00Z" }], totalCount: 1 });
    renderPage();
    await click(await screen.findByRole("button", { name: "More actions for RA-S2-01" }));
    await click(await screen.findByRole("menuitem", { name: "Sowing history" }));
    expect(await screen.findByText("12 Oct 2027 · 20 seeds from this lot · 64 in the sowing")).toBeInTheDocument();
  });

  it("offers Sowing history only for lots that were sown", async () => {
    renderPage();
    await click(await screen.findByRole("button", { name: "More actions for RA-S2-01" }));
    expect(await screen.findByRole("menuitem", { name: "Edit harvest" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Sowing history" })).not.toBeInTheDocument();
  });
});
