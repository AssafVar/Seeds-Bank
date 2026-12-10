import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { nextSeasonAndYear } from "../../libs/sowing";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls.js";
import SowSheet from "./SowSheet.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getSeedLots", "getSeedLot", "getFields", "getSowingPreview", "sow"])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const becomes = (label = "RA-S2", over = {}) => ({ lineName: "RA", startsNewLine: false, kind: "self", generation: 2, label, ...over });
const lot = (n, remaining = 240, over = {}) => ({
  pollinationId: n, lotId: n, projectId: "p1",
  mother: { plantId: `m${n}`, tag: `RA-00${n}`, removed: false }, father: { plantId: `m${n}`, tag: `RA-00${n}`, removed: false },
  isSelf: true, pollinatedOn: "2026-05-12", harvestedOn: "2026-08-03", seedCount: remaining, sownCount: 0, remaining, status: "hasSeed",
  becomes: becomes(), version: 2, ...over,
});
const page = (items, over = {}) => ({ items, totalCount: items.length, ...over });
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const group = (over = {}) => ({
  lineId: 5, lineName: "RA", startsNewLine: false, kind: "self", generation: 2, label: "RA-S2", populationName: "Autumn", action: "creates",
  existingPlantCount: 0, plantCount: 240, firstTag: "RA-S2-001", lastTag: "RA-S2-240", lotIds: [1], ...over,
});
const previewItem = (n, qty = 240, over = {}) => ({ lotId: n, quantity: qty, remaining: 240, remainingAfter: 240 - qty, mother: { plantId: `m${n}`, tag: `RA-00${n}` }, father: { plantId: `m${n}`, tag: `RA-00${n}` }, ...over });
const preview = (over = {}) => ({ total: 240, items: [previewItem(1)], groups: [group()], ...over });
const sowing = (over = {}) => ({
  id: 9, total: 240, replayed: false, canUndo: true, items: [],
  populations: [{ id: 1, lineId: 5, lineName: "RA", name: "x", label: "RA-S2", generation: 2, created: true, createdLine: false, plantCount: 240, firstTag: "RA-S2-001", lastTag: "RA-S2-240" }], ...over,
});

const onClose = jest.fn();
const onSowed = jest.fn();
const renderSheet = (props = {}) =>
  renderWithProviders(
    <SowSheet mode="one" row={lot(1)} userId="u1" projectId="p1" harvestDayPath="/hd" linesPath="/lines" hasUncounted={false} onClose={onClose} onSowed={onSowed} {...props} />,
    { authValue, route: "/app/projects/p1/inventory" }
  );
const next = () => click(screen.getByRole("button", { name: "Next" }));
const confirmButton = (name = /^Sow \d[\d,]* seeds?$/) => screen.getByRole("button", { name });

beforeEach(() => {
  jest.resetAllMocks();
  setViewport(1280);
  api.getFields.mockResolvedValue({ items: [{ id: 7, name: "North plot" }] });
  api.getSowingPreview.mockResolvedValue(preview());
  api.sow.mockResolvedValue(sowing());
});

describe("SowSheet step 1", () => {
  it("starts at all the seed left, selected so typing replaces it, with an All shortcut", async () => {
    renderSheet();
    const qty = await screen.findByLabelText("Seeds to sow");
    expect(qty).toHaveValue("240");
    expect(qty).toHaveFocus();
    expect(qty.selectionStart).toBe(0);
    expect(qty.selectionEnd).toBe(3);
    expect(screen.getByText("of 240 left")).toBeInTheDocument();
    expect(screen.getByText("Becomes RA-S2 · Generation 2")).toBeInTheDocument();
    expect(screen.getByText("1 lot · 240 seedlings")).toBeInTheDocument();
    fireEvent.change(qty, { target: { value: "100" } });
    expect(screen.getByText("1 lot · 100 seedlings")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "All 240" }));
    expect(qty).toHaveValue("240");
  });

  it("caps the starting quantity and the All shortcut at 1,000", async () => {
    renderSheet({ row: lot(1, 2400) });
    expect(await screen.findByLabelText("Seeds to sow")).toHaveValue("1000");
    expect(screen.getByRole("button", { name: "All 1,000" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Seedlings of 1,000 allowed" })).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("defaults to next season, today, and no field, and shows the reason when Next is blocked", async () => {
    renderSheet();
    const qty = await screen.findByLabelText("Seeds to sow");
    expect(screen.getByLabelText("Season")).toHaveValue(nextSeasonAndYear().season);
    expect(screen.getByLabelText("Year")).toHaveValue(String(nextSeasonAndYear().year));
    expect(await screen.findByRole("option", { name: "North plot" })).toBeInTheDocument();
    expect(screen.getByLabelText("Field (optional)")).toHaveValue("");
    fireEvent.change(qty, { target: { value: "300" } });
    expect(screen.getAllByText("Sow 1 to 240 seeds from this lot.").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.change(qty, { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.change(qty, { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Year"), { target: { value: "1800" } });
    expect(screen.getByText("Year must be between 1900 and 2100.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("explains when fields cannot be loaded and still lets the user continue", async () => {
    api.getFields.mockResolvedValue(undefined);
    renderSheet();
    expect(await screen.findByText("Could not load fields. You can set one later.")).toBeInTheDocument();
    expect(screen.getByLabelText("Field (optional)")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("picks lots grouped by what they become, Select all, search over 8 lots, and the 1,000 cap", async () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, i) => lot(i + 1, 200)),
      lot(20, 100, { becomes: becomes("BG-S1", { lineName: "BG", generation: 1 }), mother: { plantId: "m20", tag: "BG-020" }, father: { plantId: "m20", tag: "BG-020" } }),
      lot(21, 50, { becomes: null }),
    ];
    api.getSeedLots.mockResolvedValue(page(rows));
    renderSheet({ mode: "pick", row: undefined });
    expect(await screen.findByText("Becomes RA-S2 · 9 lots · 1,800 seeds")).toBeInTheDocument();
    expect(screen.getByText("Becomes BG-S1 · 1 lot · 100 seeds")).toBeInTheDocument();
    expect(screen.getByText("1 lot is not listed: it is used up or a parent was removed.")).toBeInTheDocument();
    expect(api.getSeedLots).toHaveBeenCalledWith("u1", "p1", { status: "hasSeed", pageSize: 200, sort: "remaining" });
    expect(screen.getByText("Pick at least one lot.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(screen.getByLabelText("Search by plant tag")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Select all lots that become RA-S2" }));
    // 5 lots at 200 fill the 1,000; the rest stay unticked.
    expect(screen.getAllByLabelText("Seeds to sow")).toHaveLength(5);
    expect(screen.getByText("5 lots · 1,000 seedlings")).toBeInTheDocument();
    await click(screen.getByRole("checkbox", { name: /RA-009/ }));
    expect(screen.getByText("A sowing makes at most 1,000 seedlings. Lower the numbers by 1.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Search by plant tag"), { target: { value: "BG" } });
    expect(screen.queryByRole("checkbox", { name: /RA-001/ })).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /BG-020/ })).toBeInTheDocument();
  });

  it("starts from a one-lot row and adds more lots", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1), lot(2, 80)]));
    renderSheet();
    await click(await screen.findByRole("button", { name: "Add more lots" }));
    expect(await screen.findByRole("checkbox", { name: /RA-002/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /RA-001/ })).toBeChecked();
    await click(screen.getByRole("checkbox", { name: /RA-002/ }));
    expect(screen.getByText("2 lots · 320 seedlings")).toBeInTheDocument();
  });

  it("ticks the lots that came from Harvest day at their full count", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1, 120), lot(2, 80)]));
    renderSheet({ mode: "pick", row: undefined, preselected: [lot(1, 120), lot(2, 80)] });
    expect(await screen.findByText("2 lots · 200 seedlings")).toBeInTheDocument();
  });

  it("says so when nothing can be sown", async () => {
    api.getSeedLots.mockResolvedValue(page([]));
    renderSheet({ mode: "pick", row: undefined, hasUncounted: true });
    expect(await screen.findByText("No seed is ready to sow.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Harvest day" })).toHaveAttribute("href", "/hd");
  });

  it("shows a load error with Try again", async () => {
    api.getSeedLots.mockRejectedValueOnce(httpError(500, {})).mockResolvedValue(page([lot(1)]));
    renderSheet({ mode: "pick", row: undefined });
    expect(await screen.findByText("Could not load your seed lots. Check your connection and try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("checkbox", { name: /RA-001/ })).toBeInTheDocument();
  });
});

describe("SowSheet step 2", () => {
  it("previews once, shows the group, and sows with one request id that survives a retry", async () => {
    api.sow.mockRejectedValueOnce(new Error("Network Error"));
    renderSheet();
    await screen.findByRole("option", { name: "North plot" });
    fireEvent.change(screen.getByLabelText("Field (optional)"), { target: { value: "7" } });
    await next();
    expect(await screen.findByRole("heading", { name: "Check before you sow" })).toBeInTheDocument();
    expect(api.getSowingPreview).toHaveBeenCalledTimes(1);
    const plan = api.getSowingPreview.mock.calls[0][2];
    expect(plan).toMatchObject({ items: [{ lotId: 1, quantity: 240 }], season: nextSeasonAndYear().season, year: nextSeasonAndYear().year, fieldId: 7, startNewLine: false });
    expect(await screen.findByText("RA-S2")).toBeInTheDocument();
    expect(screen.getByText("New population")).toBeInTheDocument();
    expect(screen.getByText("240 seedlings, tags RA-S2-001 to RA-S2-240")).toBeInTheDocument();
    expect(screen.getByText("RA-001 · sow 240 · 0 left after")).toBeInTheDocument();
    expect(screen.getByText(/1 lot · \w+ \d{4} · Field North plot/)).toBeInTheDocument();
    expect(screen.queryByText(/become \d populations/)).not.toBeInTheDocument();
    expect(screen.getByText("You can undo this until a seedling has data. Undone tags are not reused.")).toBeInTheDocument();

    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("Could not sow. Check your connection and try again. Nothing was sown.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(onSowed).toHaveBeenCalledWith(expect.objectContaining({ id: 9 })));
    expect(api.sow).toHaveBeenCalledTimes(2);
    const [a, b] = api.sow.mock.calls.map((c) => c[2]);
    expect(a.clientRequestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.clientRequestId).toBe(a.clientRequestId);
    expect(api.getSowingPreview).toHaveBeenCalledTimes(1);
  });

  it("goes back without asking again for an unchanged plan, and asks again after a change", async () => {
    renderSheet();
    await next();
    await screen.findByText("RA-S2");
    await click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("Seeds to sow")).toHaveValue("240");
    await next();
    await screen.findByText("RA-S2");
    expect(api.getSowingPreview).toHaveBeenCalledTimes(1);
    await click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(await screen.findByLabelText("Seeds to sow"), { target: { value: "100" } });
    await next();
    await waitFor(() => expect(api.getSowingPreview).toHaveBeenCalledTimes(2));
  });

  it("shows an info Alert and one card per group when the seed splits", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1), lot(2, 100)]));
    api.getSowingPreview.mockResolvedValue(
      preview({
        total: 340,
        items: [previewItem(1), previewItem(2, 100, { remaining: 100, remainingAfter: 0 })],
        groups: [group(), group({ label: "RA-S3", generation: 3, action: "joins", existingPlantCount: 12, plantCount: 100, firstTag: "RA-S3-013", lastTag: "RA-S3-112", lotIds: [2] })],
      })
    );
    renderSheet({ mode: "pick", row: undefined, preselected: [lot(1), lot(2, 100)] });
    await screen.findByText("2 lots · 340 seedlings");
    await next();
    expect(await screen.findByText("These seeds become 2 populations. Their parents are in different lines or generations, so each group gets its own population.")).toBeInTheDocument();
    expect(screen.getByText("Adds to an existing population")).toBeInTheDocument();
    expect(screen.getByText("100 seedlings, tags RA-S3-013 to RA-S3-112, added after the 12 plants already there")).toBeInTheDocument();
    expect(screen.getByText("RA-002 · sow 100 · 0 left after")).toBeInTheDocument();
    expect(confirmButton("Sow 340 seeds")).toBeEnabled();
  });

  it("founders starting one line offer a name; several lines are named automatically", async () => {
    api.getSowingPreview.mockResolvedValue(preview({ groups: [group({ startsNewLine: true, label: "RA-S1", generation: 1 })] }));
    renderSheet();
    await next();
    expect(await screen.findByText("Each founder plant starts its own line, as S1.")).toBeInTheDocument();
    expect(screen.getByText("Starts a new line")).toBeInTheDocument();
    userEvent.type(screen.getByLabelText("New line name (optional)"), "Early Red");
    // The tags depend on the name: Sow waits for a fresh preview that carries it.
    expect(confirmButton("Sow 240 seeds")).toBeDisabled();
    await waitFor(() => expect(confirmButton("Sow 240 seeds")).toBeEnabled(), { timeout: 4000 });
    expect(api.getSowingPreview).toHaveBeenCalledTimes(2);
    expect(api.getSowingPreview.mock.calls[1][2]).toMatchObject({ newLineName: "Early Red" });
    await click(confirmButton("Sow 240 seeds"));
    await waitFor(() => expect(api.sow).toHaveBeenCalled());
    expect(api.sow.mock.calls[0][2]).toMatchObject({ newLineName: "Early Red", startNewLine: false });
  });

  it("says each plant starts its own line when every group starts one", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1), lot(2, 100)]));
    api.getSowingPreview.mockResolvedValue(
      preview({ total: 340, items: [previewItem(1), previewItem(2, 100)], groups: [group({ startsNewLine: true }), group({ startsNewLine: true, label: "BG-S1", lotIds: [2] })] })
    );
    renderSheet({ mode: "pick", row: undefined, preselected: [lot(1), lot(2, 100)] });
    await screen.findByText("2 lots · 340 seedlings");
    await next();
    expect(await screen.findByText(/Each plant starts its own line, so each gets its own population\./)).toBeInTheDocument();
    expect(screen.queryByText(/different lines or generations/)).not.toBeInTheDocument();
  });

  it("founders starting several lines get no name field", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1), lot(2, 100)]));
    api.getSowingPreview.mockResolvedValue(
      preview({ total: 340, items: [previewItem(1), previewItem(2, 100)], groups: [group({ startsNewLine: true }), group({ startsNewLine: true, label: "BG-S1", lotIds: [2] })] })
    );
    renderSheet({ mode: "pick", row: undefined, preselected: [lot(1), lot(2, 100)] });
    await screen.findByText("2 lots · 340 seedlings");
    await next();
    expect(await screen.findByText("Lines are named automatically. You can rename them later in Lines & populations.")).toBeInTheDocument();
    expect(screen.queryByLabelText("New line name (optional)")).not.toBeInTheDocument();
  });

  it("one pair of parents offers stay or start a new line, and asks again on the change", async () => {
    renderSheet();
    await next();
    expect(await screen.findByRole("radio", { name: "Stay in line RA (default)" })).toBeChecked();
    expect(screen.queryByLabelText("New line name (optional)")).not.toBeInTheDocument();
    api.getSowingPreview.mockResolvedValue(preview({ groups: [group({ startsNewLine: true, lineName: "New" })] }));
    await click(screen.getByRole("radio", { name: "Start a new line from these seedlings" }));
    await waitFor(() => expect(api.getSowingPreview).toHaveBeenCalledTimes(2));
    expect(api.getSowingPreview.mock.calls[1][2]).toMatchObject({ startNewLine: true });
    expect(await screen.findByLabelText("New line name (optional)")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Start a new line from these seedlings" })).toBeChecked();
  });

  it("several pairs that do not start lines get no choice", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1), lot(2, 100)]));
    api.getSowingPreview.mockResolvedValue(preview({ total: 340, items: [previewItem(1), previewItem(2, 100, { mother: { plantId: "z", tag: "RA-002" } })] }));
    renderSheet({ mode: "pick", row: undefined, preselected: [lot(1), lot(2, 100)] });
    await screen.findByText("2 lots · 340 seedlings");
    await next();
    expect(await screen.findByText("To start a new line, sow one pair of parents at a time.")).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });

  it("explains the newLineName 400 and hides the name field", async () => {
    api.getSowingPreview.mockResolvedValue(preview({ groups: [group({ startsNewLine: true })] }));
    api.sow.mockRejectedValue(httpError(400, { title: "x", errors: { NewLineName: ["Only one."] } }));
    renderSheet();
    await next();
    userEvent.type(await screen.findByLabelText("New line name (optional)"), "Early");
    await waitFor(() => expect(confirmButton("Sow 240 seeds")).toBeEnabled(), { timeout: 4000 });
    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("These seeds start one new line per pair of parents. Leave the name blank, or sow one pair of parents at a time.")).toBeInTheDocument();
    expect(screen.queryByLabelText("New line name (optional)")).not.toBeInTheDocument();
  });

  it("shows a taken line name under the field", async () => {
    api.getSowingPreview.mockResolvedValue(preview({ groups: [group({ startsNewLine: true })] }));
    api.sow.mockRejectedValue(httpError(409, { message: "Taken.", code: "line_name_taken", field: "newLineName" }));
    renderSheet();
    await next();
    userEvent.type(await screen.findByLabelText("New line name (optional)"), "Early");
    await waitFor(() => expect(confirmButton("Sow 240 seeds")).toBeEnabled(), { timeout: 4000 });
    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("A line with this name exists. Pick another name.")).toBeInTheDocument();
  });

  it("blocks an invalid line name before sowing", async () => {
    api.getSowingPreview.mockResolvedValue(preview({ groups: [group({ startsNewLine: true })] }));
    renderSheet();
    await next();
    fireEvent.change(await screen.findByLabelText("New line name (optional)"), { target: { value: "Bad <name>" } });
    expect(screen.getByText("A line name can use letters, numbers, spaces and hyphens, up to 40 characters.")).toBeInTheDocument();
    expect(confirmButton("Sow 240 seeds")).toBeDisabled();
  });

  it("returns to step 1 with the lot marked when only 40 seeds are left, and reads the lot again", async () => {
    api.sow.mockRejectedValue(httpError(409, { message: "Only 40 seeds left.", field: "items[0].quantity", code: "over_sown" }));
    api.getSeedLot.mockResolvedValue(lot(1, 40));
    renderSheet();
    await next();
    await screen.findByText("RA-S2");
    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("Only 40 seeds left.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sow seed" })).toBeInTheDocument();
    const qty = screen.getByLabelText("Seeds to sow");
    expect(qty).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(api.getSeedLot).toHaveBeenCalledWith("u1", "p1", 1));
    await waitFor(() => expect(screen.getByRole("button", { name: "All 40" })).toBeInTheDocument());
  });

  it("offers to remove a lot whose plant was removed, and Harvest day for an uncounted lot", async () => {
    api.getSeedLots.mockResolvedValue(page([lot(1), lot(2, 100)]));
    api.sow.mockRejectedValueOnce(httpError(409, { message: "m", field: "items[1].lotId", code: "parent_removed" }));
    renderSheet({ mode: "pick", row: undefined, preselected: [lot(1), lot(2, 100)] });
    await screen.findByText("2 lots · 340 seedlings");
    await next();
    await screen.findByText("RA-S2");
    await click(confirmButton("Sow 340 seeds"));
    expect(await screen.findByText("The plant this seed came from was removed, so the seed cannot be sown.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Remove this lot" }));
    expect(screen.getByText("1 lot · 240 seedlings")).toBeInTheDocument();

    api.getSowingPreview.mockRejectedValueOnce(httpError(409, { message: "m", field: "items[0].lotId", code: "lot_not_counted" }));
    await next();
    expect(await screen.findByText("Count the seed of this lot before sowing it.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Harvest day" })).toHaveAttribute("href", "/hd");
  });

  it("shows 429, quota, write conflict, batch mismatch and 403 messages", async () => {
    renderSheet();
    await next();
    await screen.findByText("RA-S2");
    api.sow.mockRejectedValueOnce(httpError(429, {}));
    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("Too many requests. Wait a few seconds, then try again. Nothing was sown.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();

    api.sow.mockRejectedValueOnce(httpError(409, { message: "This project is at its limit of 20,000 plants.", code: "quota_exceeded" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled(), { timeout: 8000 });
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This project is at its limit of 20,000 plants.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Lines & populations" })).toHaveAttribute("href", "/lines");

    api.sow.mockRejectedValueOnce(httpError(409, { message: "m", code: "write_conflict" }));
    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("Someone else changed this project at the same moment. Try again.")).toBeInTheDocument();

    api.sow.mockRejectedValueOnce(httpError(403, {}));
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You do not have permission to change this project.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("goes back to step 1 on a batch mismatch and uses a new request id", async () => {
    renderSheet();
    await next();
    await screen.findByText("RA-S2");
    api.sow.mockRejectedValueOnce(httpError(409, { message: "m", code: "batch_mismatch" }));
    await click(confirmButton("Sow 240 seeds"));
    expect(await screen.findByText("That request was already used for a different sowing. Check the seed numbers and sow again.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Sow seed" })).toBeInTheDocument();
    await next();
    await screen.findByText("RA-S2");
    await click(confirmButton("Sow 240 seeds"));
    await waitFor(() => expect(api.sow).toHaveBeenCalledTimes(2));
    expect(api.sow.mock.calls[1][2].clientRequestId).not.toBe(api.sow.mock.calls[0][2].clientRequestId);
  });

  it("keeps Sow disabled when the preview fails, with Try again", async () => {
    api.getSowingPreview.mockRejectedValueOnce(httpError(500, {}));
    renderSheet();
    await next();
    expect(await screen.findByText("Could not check what these seeds become.")).toBeInTheDocument();
    expect(confirmButton("Sow 240 seeds")).toBeDisabled();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("RA-S2")).toBeInTheDocument();
    expect(confirmButton("Sow 240 seeds")).toBeEnabled();
  });

  it("blocks closing while the sowing request runs", async () => {
    let finish;
    api.sow.mockReturnValue(new Promise((r) => { finish = r; }));
    renderSheet();
    await next();
    await screen.findByText("RA-S2");
    await click(confirmButton("Sow 240 seeds"));
    expect(screen.getByRole("button", { name: "Sowing…" })).toBeDisabled();
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" })).toBeDisabled();
    await act(async () => { finish(sowing()); });
    expect(onSowed).toHaveBeenCalled();
  });
});
