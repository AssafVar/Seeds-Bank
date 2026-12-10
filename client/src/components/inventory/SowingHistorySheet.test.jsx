import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import * as api from "../../services/serverCalls.js";
import SowingHistorySheet from "./SowingHistorySheet.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getLotSowings", "getSowing", "undoSowing", "getSeedLot"])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const row = { pollinationId: 1, lotId: 11, mother: { plantId: "m", tag: "RA-004" }, father: { plantId: "m", tag: "RA-004" }, isSelf: true, seedCount: 620, sownCount: 380 };
const history = (items, over = {}) => ({ items, totalCount: items.length, page: 1, pageSize: 25, ...over });
const entry = (id, over = {}) => ({ sowingId: id, sownOn: "2027-10-12", quantity: 120, total: 620, populations: ["RA-S1 Autumn 2027"], createdAt: "2027-10-12T10:00:00Z", ...over });
const sowingDto = (over = {}) => ({
  id: 5, total: 620, canUndo: true, undoBlockedReason: null, items: [{ lotId: 11 }, { lotId: 12 }, { lotId: 13 }],
  populations: [
    { id: 1, lineId: 5, plantCount: 240, firstTag: "RA-S1-001", lastTag: "RA-S1-240" },
    { id: 2, lineId: 6, plantCount: 380, firstTag: "RA-S2-001", lastTag: "RA-S2-380" },
  ], ...over,
});
const httpError = (status, data) => ({ response: { status, data } });
const click = (el) => act(async () => { userEvent.click(el); });
const onUndone = jest.fn();
const onClose = jest.fn();
const renderSheet = () =>
  renderWithProviders(
    <Routes>
      <Route path="/app/projects/:projectId/inventory" element={<SowingHistorySheet row={row} userId="u1" projectId="p1" onClose={onClose} onUndone={onUndone} />} />
      <Route path="*" element={<p>Lines page</p>} />
    </Routes>,
    { authValue, route: "/app/projects/p1/inventory" }
  );

beforeEach(() => {
  jest.resetAllMocks();
  setViewport(1280);
  api.getLotSowings.mockResolvedValue(history([entry(5)]));
});

describe("Sowing history", () => {
  it("lists the sowings of the lot with the plain summary line", async () => {
    renderSheet();
    expect(await screen.findByText("12 Oct 2027 · 120 seeds from this lot · 620 in the sowing")).toBeInTheDocument();
    expect(screen.getByText("RA-S1 Autumn 2027")).toBeInTheDocument();
    expect(screen.getByText("RA-004 · Sown 380 of 620")).toBeInTheDocument();
    expect(api.getLotSowings).toHaveBeenCalledWith("u1", "p1", 11, { page: 1, pageSize: 25 });
  });

  it("shows each population as line, label and place, and falls back to the names", async () => {
    api.getLotSowings.mockResolvedValue(history([entry(5, { groups: [{ lineName: "RevLine A", label: "S1", populationName: "Spring 2027 · No field yet" }] }), entry(6)]));
    renderSheet();
    expect(await screen.findByText("RevLine A · S1 — Spring 2027 · No field yet")).toBeInTheDocument();
    expect(screen.getByText("RA-S1 Autumn 2027")).toBeInTheDocument();
  });

  it("shows the empty state, a load error with Try again, and the 403 text", async () => {
    api.getLotSowings.mockResolvedValueOnce(history([]));
    const first = renderSheet();
    expect(await screen.findByText("No seed from this lot was sown.")).toBeInTheDocument();
    first.unmount();
    api.getLotSowings.mockRejectedValueOnce(httpError(500, {})).mockResolvedValue(history([entry(5)]));
    const second = renderSheet();
    expect(await screen.findByText("Could not load the sowing history. Check your connection and try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/120 seeds from this lot/)).toBeInTheDocument();
    second.unmount();
    api.getLotSowings.mockRejectedValue(httpError(403, {}));
    renderSheet();
    expect(await screen.findByText("You do not have permission to see this project's seed.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("asks first, shows the live counts, then undoes the whole sowing", async () => {
    api.getSowing.mockResolvedValue(sowingDto());
    api.undoSowing.mockResolvedValue(undefined);
    api.getSeedLot.mockResolvedValue({ ...row, sownCount: 260 });
    renderSheet();
    await click(await screen.findByRole("button", { name: /Undo sowing of/ }));
    expect(await screen.findByRole("dialog", { name: "Undo this sowing?" })).toBeInTheDocument();
    expect(api.getSowing).toHaveBeenCalledWith("u1", "p1", 5);
    expect(screen.getByText(/This removes 620 seedlings \(RA-S1-001 to RA-S1-240 and RA-S2-001 to RA-S2-380\) and puts 620 seeds back into the 3 lots they came from\. The tags are not reused/)).toBeInTheDocument();
    expect(screen.getByText("This undoes the whole sowing, from 3 lots.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep sowing" })).toHaveFocus();
    expect(api.undoSowing).not.toHaveBeenCalled();
    api.getLotSowings.mockResolvedValue(history([]));
    await click(screen.getByRole("button", { name: "Undo sowing" }));
    await waitFor(() => expect(api.undoSowing).toHaveBeenCalledWith("u1", "p1", 5));
    await waitFor(() => expect(onUndone).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), { ok: true }));
    expect(await screen.findByText("No seed from this lot was sown.")).toBeInTheDocument();
    expect(await screen.findByText("RA-004 · Sown 260 of 620")).toBeInTheDocument();
  });

  it("says how many seedlings are left when some were deleted by hand", async () => {
    api.getSowing.mockResolvedValue(sowingDto({ populations: [{ id: 1, lineId: 5, plantCount: 600, firstTag: "A-1", lastTag: "A-620" }], items: [{ lotId: 11 }] }));
    renderSheet();
    await click(await screen.findByRole("button", { name: /Undo sowing of/ }));
    expect(await screen.findByText(/This removes the 600 seedlings that are left and puts 620 seeds back into the lot\./)).toBeInTheDocument();
  });

  it("blocks the undo with the server's reason when a seedling already has data", async () => {
    api.getSowing.mockResolvedValue(sowingDto({ canUndo: false, undoBlockedReason: "3 seedlings already have observations." }));
    renderSheet();
    await click(await screen.findByRole("button", { name: /Undo sowing of/ }));
    expect(await screen.findByRole("dialog", { name: "This sowing cannot be undone" })).toBeInTheDocument();
    expect(screen.getByText("3 seedlings already have observations.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo sowing" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open Lines" })).toHaveAttribute("href", "/app/projects/p1/lines");
    await click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "This sowing cannot be undone" })).not.toBeInTheDocument());
    expect(api.undoSowing).not.toHaveBeenCalled();
  });

  it("keeps the dialog open with the server's reason when the undo turns out to be blocked", async () => {
    api.getSowing.mockResolvedValue(sowingDto());
    api.undoSowing.mockRejectedValue(httpError(409, { message: "This sowing cannot be undone. 3 seedlings already have observations.", code: "undo_blocked" }));
    renderSheet();
    await click(await screen.findByRole("button", { name: /Undo sowing of/ }));
    await click(await screen.findByRole("button", { name: "Undo sowing" }));
    expect(await screen.findByText("This sowing cannot be undone. 3 seedlings already have observations.")).toBeInTheDocument();
    expect(onUndone).not.toHaveBeenCalled();
  });

  it("treats a 404 on undo as already done", async () => {
    api.getSowing.mockResolvedValue(sowingDto());
    api.undoSowing.mockRejectedValue(httpError(404, {}));
    renderSheet();
    await click(await screen.findByRole("button", { name: /Undo sowing of/ }));
    await click(await screen.findByRole("button", { name: "Undo sowing" }));
    await waitFor(() => expect(onUndone).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ gone: true })));
  });

  it("shows a loading spinner then a retry when the sowing cannot be read", async () => {
    api.getSowing.mockRejectedValueOnce(httpError(500, {})).mockResolvedValue(sowingDto());
    renderSheet();
    await click(await screen.findByRole("button", { name: /Undo sowing of/ }));
    expect(await screen.findByText("Could not read this sowing. Check your connection and try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Undo sowing" })).toBeInTheDocument();
  });
});
