import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { decisionOf, rankedItem, rankingResponse } from "../../test-utils/selectionFixtures.js";
import * as api from "../../services/serverCalls.js";
import SuggestDialog from "./SuggestDialog.jsx";

jest.mock("../../services/serverCalls.js", () => require("../../test-utils/serverCallsMock").mockServerCalls(["getPopulationRanking", "bulkDecisions"]));

jest.setTimeout(30000);

const click = (el) => act(async () => { userEvent.click(el); });
const httpError = (status, data) => ({ response: { status, data } });

const twelve = () =>
  Array.from({ length: 12 }, (_, i) => {
    const n = i + 1;
    return rankedItem(n, n === 2 ? { decision: decisionOf("maybe") } : n === 5 ? { decision: decisionOf("discard") } : n === 8 ? { decision: decisionOf("keep") } : {});
  });

const open = async (items = twelve(), onApplied = jest.fn(), onClose = jest.fn()) => {
  api.getPopulationRanking.mockResolvedValue(rankingResponse(items));
  renderWithProviders(<SuggestDialog open userId="u1" projectId="p1" populationId={10} onClose={onClose} onApplied={onApplied} />, { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) });
  const dialog = await screen.findByRole("dialog", { name: "Suggest the best plants" });
  await within(dialog).findByRole("textbox", { name: "How many plants" });
  return { dialog, onApplied, onClose };
};

beforeEach(() => {
  jest.resetAllMocks();
  setViewport(1280);
  api.bulkDecisions.mockResolvedValue({ saved: 1, cleared: 0 });
});

describe("SuggestDialog", () => {
  it("reads the whole rank order once and defaults to the top 10", async () => {
    const { dialog } = await open();
    expect(api.getPopulationRanking).toHaveBeenCalledTimes(1);
    expect(api.getPopulationRanking).toHaveBeenCalledWith("u1", "p1", 10, { page: 1, pageSize: 500, list: "ranked", sort: "rank", decision: "any", includeOrder: true });
    expect(within(dialog).getByRole("textbox", { name: "How many plants" })).toHaveValue("10");
    expect(within(dialog).getByText("These plants will be marked Keep. Cut plants are never included.")).toBeInTheDocument();
  });

  it("looks only at ranks 1 to N: decided plants are skipped, never replaced from further down", async () => {
    const { dialog } = await open();
    // top 10 holds 3 decided plants (ranks 2, 5, 8): 7 are marked Keep, rank 11 and 12 are not reached
    expect(within(dialog).getByText("7 plants will be marked Keep. 3 skipped because you already decided them.")).toBeInTheDocument();
    const skipped = within(within(dialog).getByRole("list", { name: "Skipped plants" }));
    expect(skipped.getByText("Already Maybe")).toBeInTheDocument();
    expect(skipped.getByText("Already Discard")).toBeInTheDocument();
    expect(skipped.getByText("Already Keep")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Mark P-0011 as Keep")).not.toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Apply to 7 plants" }));
    const sent = api.bulkDecisions.mock.calls[0][3].items.map((i) => i.plantId);
    expect(sent).toEqual(["pl-1", "pl-3", "pl-4", "pl-6", "pl-7", "pl-9", "pl-10"]);
    expect(api.bulkDecisions.mock.calls[0][3].items.every((i) => i.decision === "keep")).toBe(true);
  });

  it("returns what was applied, with each plant's previous decision, for Undo", async () => {
    const { dialog, onApplied } = await open();
    await click(within(dialog).getByRole("checkbox", { name: "Also change plants I already decided" }));
    expect(within(dialog).getByText("9 plants will be marked Keep. 2 of them change from another decision.")).toBeInTheDocument();
    expect(within(dialog).getByText("Now Maybe, will change to Keep")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Apply to 9 plants" }));
    await waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
    const { count, changes } = onApplied.mock.calls[0][0];
    expect(count).toBe(9);
    expect(changes.find((c) => c.plantId === "pl-2").prev).toBe("maybe");
    expect(changes.find((c) => c.plantId === "pl-1").prev).toBeNull();
  });

  it("lets the user untick a plant, select none and select all", async () => {
    const { dialog } = await open();
    await click(within(dialog).getByRole("checkbox", { name: "Mark P-001 as Keep" }));
    expect(within(dialog).getByText(/^6 plants will be marked Keep\./)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply to 6 plants" })).toBeEnabled();
    await click(within(dialog).getByRole("button", { name: "Select none" }));
    expect(within(dialog).getByRole("button", { name: "Apply to 0 plants" })).toBeDisabled();
    await click(within(dialog).getByRole("button", { name: "Select all" }));
    expect(within(dialog).getByRole("button", { name: "Apply to 7 plants" })).toBeEnabled();
  });

  it("works from a share of the ranked plants, rounded up", async () => {
    const { dialog } = await open();
    await click(within(dialog).getByRole("radio", { name: "Top share of plants" }));
    const field = within(dialog).getByRole("textbox", { name: "Percent of ranked plants" });
    expect(field).toHaveValue("10");
    expect(within(dialog).getByText("1 plant will be marked Keep. 1 skipped because you already decided them.")).toBeInTheDocument();
    userEvent.clear(field);
    userEvent.type(field, "50");
    expect(within(dialog).getByText("4 plants will be marked Keep. 2 skipped because you already decided them.")).toBeInTheDocument();
  });

  it("checks the number and says when nothing can be applied", async () => {
    const { dialog } = await open([rankedItem(1, { decision: decisionOf("keep") }), rankedItem(2, { decision: decisionOf("maybe") }), rankedItem(3)]);
    const field = within(dialog).getByRole("textbox", { name: "How many plants" });
    userEvent.clear(field);
    userEvent.type(field, "2");
    expect(within(dialog).getByText(/Nothing to apply: every plant in the top 2 is already decided\./)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply to 0 plants" })).toBeDisabled();
    userEvent.clear(field);
    userEvent.type(field, "9");
    expect(within(dialog).getByText("Pick a number from 1 to 3.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Apply to 0 plants" })).toBeDisabled();
  });

  it("keeps the dialog and the ticks open when applying fails", async () => {
    const { dialog, onApplied } = await open();
    api.bulkDecisions.mockRejectedValueOnce(httpError(409, { message: "x", code: "plant_not_in_population" }));
    await click(within(dialog).getByRole("checkbox", { name: "Mark P-001 as Keep" }));
    await click(within(dialog).getByRole("button", { name: "Apply to 6 plants" }));
    expect(await within(dialog).findByText("A plant in the list is no longer in this population. Nothing was changed. Close this window and try again.")).toBeInTheDocument();
    expect(onApplied).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("checkbox", { name: "Mark P-001 as Keep" })).not.toBeChecked();
    api.bulkDecisions.mockRejectedValueOnce(httpError(429));
    await click(within(dialog).getByRole("button", { name: "Apply to 6 plants" }));
    expect(await within(dialog).findByText("Too many requests. Wait a moment and try again. Nothing was changed.")).toBeInTheDocument();
  });

  it("closes without saving anything", async () => {
    const { dialog, onClose } = await open();
    await click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(api.bulkDecisions).not.toHaveBeenCalled();
  });

  it("shows a load error with Retry", async () => {
    api.getPopulationRanking.mockRejectedValueOnce(httpError(500)).mockResolvedValue(rankingResponse([rankedItem(1), rankedItem(2)]));
    renderWithProviders(<SuggestDialog open userId="u1" projectId="p1" populationId={10} onClose={jest.fn()} onApplied={jest.fn()} />, { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) });
    expect(await screen.findByText("Could not load the ranking. Check your connection and try again.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("textbox", { name: "How many plants" })).toHaveValue("2");
  });

  it("reads a second page when more than 500 plants are ranked", async () => {
    const first = Array.from({ length: 500 }, (_, i) => rankedItem(i + 1));
    const second = Array.from({ length: 20 }, (_, i) => rankedItem(i + 501));
    api.getPopulationRanking
      .mockResolvedValueOnce(rankingResponse(first, { rankedCount: 520, plantCount: 520 }))
      .mockResolvedValueOnce(rankingResponse(second, { rankedCount: 520, plantCount: 520 }));
    renderWithProviders(<SuggestDialog open userId="u1" projectId="p1" populationId={10} onClose={jest.fn()} onApplied={jest.fn()} />, { authValue: buildAuthValue({ activeUser: { userId: "u1" } }) });
    await screen.findByRole("textbox", { name: "How many plants" });
    expect(api.getPopulationRanking).toHaveBeenCalledTimes(2);
    expect(api.getPopulationRanking).toHaveBeenLastCalledWith("u1", "p1", 10, expect.objectContaining({ page: 2, pageSize: 500 }));
  });
});
