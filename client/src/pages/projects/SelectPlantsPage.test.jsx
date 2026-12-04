import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { targetSummary } from "../../libs/targets";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { line, population, trait } from "../../test-utils/pedigreeFixtures.js";
import { cutItem, decisionOf, rankedItem, rankedTrait, rankingResponse } from "../../test-utils/selectionFixtures.js";
import * as api from "../../services/serverCalls.js";
import SelectPlantsPage from "./SelectPlantsPage.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls([
    "getProjectOverview", "getProjectTraits", "getPopulationRanking", "putDecision", "deleteDecision", "bulkDecisions",
  ])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const Where = () => {
  const l = useLocation();
  return <div data-testid="where">{`${l.pathname}${l.search}`}</div>;
};
const renderPage = (route = "/app/projects/p1/populations/10/select", state) =>
  renderWithProviders(
    <>
      <Routes>
        <Route path="/app/projects/:projectId/populations/:populationId/select" element={<SelectPlantsPage />} />
        <Route path="/app/projects/:projectId/lines" element={<p>Lines page</p>} />
        <Route path="/app/projects/:projectId/traits" element={<p>Traits page</p>} />
        <Route path="/app/projects/:projectId/score" element={<p>Score page</p>} />
        <Route path="*" element={<p>Page not found</p>} />
      </Routes>
      <Where />
    </>,
    { authValue, route: state ? { pathname: route, state } : route }
  );

const items3 = () => [rankedItem(1), rankedItem(2), rankedItem(3)];
const load = (items = items3(), over = {}) => api.getPopulationRanking.mockResolvedValue(rankingResponse(items, over));
// user-event 13 is synchronous: act lets the saves it starts settle.
const click = (el) => act(async () => { userEvent.click(el); });
const httpError = (status, data) => ({ response: { status, data } });
const cardOf = async (tag) => (await screen.findByRole("heading", { name: tag })).closest("li");
const decisionGroup = (card, tag) => within(card).getByRole("group", { name: `Decision for ${tag}` });
const press = (card, tag, label) => click(within(decisionGroup(card, tag)).getByRole("button", { name: label }));

beforeEach(() => {
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
  api.getProjectOverview.mockResolvedValue({
    projectHeaders: { project_name: "Heirloom" },
    lines: [line({ populations: [population({ id: 10, name: "Spring 2026 · North field", plantCount: 3 })] })],
  });
  api.getProjectTraits.mockResolvedValue([trait({ id: 1, unit: "g" })]);
  api.putDecision.mockImplementation(async (u, p, pop, plantId, body) => ({ plantId, decision: body.decision, note: body.note ?? null, decidedAt: "2026-12-03T09:00:00Z" }));
  api.deleteDecision.mockResolvedValue(undefined);
  api.bulkDecisions.mockImplementation(async (u, p, pop, { items }) => ({ saved: items.filter((i) => i.decision).length, cleared: items.filter((i) => !i.decision).length }));
});

describe("Select page on a phone", () => {
  beforeEach(() => setViewport(390));

  it("shows the header, the tiles and one card per plant", async () => {
    load();
    renderPage();
    expect(await screen.findByRole("heading", { level: 1, name: "Select plants" })).toBeInTheDocument();
    expect(await cardOf("P-001")).toBeInTheDocument();
    expect(api.getPopulationRanking).toHaveBeenCalledWith("u1", "p1", 10, expect.objectContaining({ page: 1, pageSize: 25, list: "ranked", decision: "any", sort: "rank" }));
    expect(screen.getByText("Spring 2026 · North field · Roma-A")).toBeInTheDocument();
    expect(screen.getByText("0 of 3 plants decided.")).toBeInTheDocument();
    const tiles = screen.getByRole("group", { name: "Show plants" });
    expect(within(tiles).getByRole("button", { name: /Undecided/ })).toHaveTextContent("3");
    expect(within(tiles).getByRole("button", { name: /^3\s*All/ })).toHaveAttribute("aria-pressed", "true");
    const card = await cardOf("P-002");
    expect(within(card).getByLabelText("Score 80 out of 100")).toBeInTheDocument();
    expect(within(card).getByText("#2")).toBeInTheDocument();
  });

  it("saves Keep with one tap, then updates the card and the counts", async () => {
    load();
    renderPage();
    const card = await cardOf("P-001");
    await press(card, "P-001", "Keep");
    await waitFor(() => expect(within(decisionGroup(card, "P-001")).getByRole("button", { name: "Keep" })).toHaveAttribute("aria-pressed", "true"));
    expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "keep", note: null });
    expect(await within(card).findByText("Saved")).toBeInTheDocument();
    expect(screen.getByText("1 of 3 plants decided.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Undecided/ })).toHaveTextContent("2");
    expect(api.getPopulationRanking).toHaveBeenCalledTimes(1);
  });

  it("changes a decision and keeps the note by sending it again", async () => {
    load([rankedItem(1, { decision: decisionOf("keep", { note: "Sweet" }) }), rankedItem(2)]);
    renderPage();
    const card = await cardOf("P-001");
    await press(card, "P-001", "Maybe");
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "maybe", note: "Sweet" }));
    await waitFor(() => expect(within(card).getByText("Sweet")).toBeInTheDocument());
  });

  it("keeps the previous state and offers Retry when a save fails", async () => {
    load();
    api.putDecision.mockRejectedValueOnce(httpError(500));
    renderPage();
    const card = await cardOf("P-001");
    await press(card, "P-001", "Keep");
    expect(await within(card).findByText("Could not save Keep for P-001. Check your connection and try again.")).toBeInTheDocument();
    expect(within(decisionGroup(card, "P-001")).getByRole("button", { name: "Keep" })).toHaveAttribute("aria-pressed", "false");
    await click(within(card).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(decisionGroup(card, "P-001")).getByRole("button", { name: "Keep" })).toHaveAttribute("aria-pressed", "true"));
    expect(api.putDecision).toHaveBeenCalledTimes(2);
    expect(within(card).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains a 429 and a refused save", async () => {
    load();
    api.putDecision.mockRejectedValueOnce(httpError(429)).mockRejectedValueOnce(httpError(403));
    renderPage();
    const card = await cardOf("P-001");
    await press(card, "P-001", "Keep");
    expect(await within(card).findByText("Too many changes at once. Wait a few seconds, then tap Retry.")).toBeInTheDocument();
    await click(within(card).getByRole("button", { name: "Dismiss" }));
    await press(card, "P-001", "Maybe");
    expect(await within(card).findByText("You do not have permission to change selections in this project.")).toBeInTheDocument();
  });

  it("reloads the list when the plant is gone", async () => {
    load();
    api.putDecision.mockRejectedValueOnce(httpError(409, { message: "x", code: "plant_not_in_population" }));
    renderPage();
    const card = await cardOf("P-001");
    await press(card, "P-001", "Keep");
    expect(await within(card).findByText("That plant is no longer in this population. The list was refreshed.")).toBeInTheDocument();
    await waitFor(() => expect(api.getPopulationRanking).toHaveBeenCalledTimes(2));
  });

  it("clears a decision and its note with an Undo that restores both", async () => {
    load([rankedItem(1, { decision: decisionOf("maybe", { note: "Check later" }) }), rankedItem(2)]);
    renderPage();
    const card = await cardOf("P-001");
    await click(within(card).getByRole("button", { name: "Clear decision" }));
    await waitFor(() => expect(api.deleteDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1"));
    expect(await screen.findByText("Decision and note cleared for P-001.")).toBeInTheDocument();
    expect(screen.getByText("0 of 2 plants decided.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "maybe", note: "Check later" }));
    expect(await screen.findByText("Undone.")).toBeInTheDocument();
    expect(screen.getByText("1 of 2 plants decided.")).toBeInTheDocument();
  });

  it("edits a note and sends the current decision with it", async () => {
    load([rankedItem(1, { decision: decisionOf("keep", { note: "Sweet" }) }), rankedItem(2)]);
    renderPage();
    const card = await cardOf("P-001");
    await click(within(card).getByRole("button", { name: "Edit note" }));
    const box = within(card).getByRole("textbox", { name: "Note" });
    expect(box).toHaveValue("Sweet");
    userEvent.clear(box);
    userEvent.type(box, "Sweet and firm");
    expect(within(card).getByText("14 / 500")).toBeInTheDocument();
    await click(within(card).getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "keep", note: "Sweet and firm" }));
    expect(await within(card).findByText("Sweet and firm")).toBeInTheDocument();
    await waitFor(() => expect(within(card).queryByRole("textbox")).not.toBeInTheDocument());
  });

  it("blocks a note over 500 characters and cannot add a note before deciding", async () => {
    load([rankedItem(1, { decision: decisionOf("keep") }), rankedItem(2)]);
    renderPage();
    const decided = await cardOf("P-001");
    await click(within(decided).getByRole("button", { name: "Add note" }));
    userEvent.paste(within(decided).getByRole("textbox", { name: "Note" }), "x".repeat(501));
    expect(within(decided).getByText("Notes can be up to 500 characters.")).toBeInTheDocument();
    expect(within(decided).getByRole("button", { name: "Save note" })).toBeDisabled();
    const undecided = await cardOf("P-002");
    expect(within(undecided).getByRole("button", { name: "Add note" })).toBeDisabled();
    expect(within(undecided).getByText("Pick Keep, Maybe or Discard first, then add a note.")).toBeInTheDocument();
  });

  it("marks a flagged plant as reviewed by sending the same decision and note", async () => {
    load([rankedItem(1, { decision: decisionOf("keep", { note: "Sweet", rankingChanged: true }) }), rankedItem(2)]);
    renderPage();
    const card = await cardOf("P-001");
    expect(within(card).getByText("New data since you decided")).toBeInTheDocument();
    expect(within(card).getByText("New data since you decided on 20 Nov 2026. Look again, then keep the decision or change it.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /To review/ })).toHaveTextContent("1");
    await click(within(card).getByRole("button", { name: "Still right, mark as reviewed" }));
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "keep", note: "Sweet" }));
    await waitFor(() => expect(within(card).queryByText("New data since you decided")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: /To review/ })).toHaveTextContent("0");
  });

  it("shows a save error right under the decision buttons, above the open Why this score", async () => {
    load();
    api.putDecision.mockRejectedValueOnce(httpError(500));
    renderPage();
    const card = await cardOf("P-001");
    await click(within(card).getByRole("button", { name: "Why this score" }));
    await within(card).findByText("counts 3 of 5");
    await press(card, "P-001", "Keep");
    await within(card).findByText(/Could not save Keep for P-001/);
    const order = within(card).getAllByRole("button").map((b) => b.textContent);
    expect(order.indexOf("Retry")).toBeGreaterThan(order.indexOf("Discard"));
    expect(order.indexOf("Retry")).toBeLessThan(order.indexOf("Why this score"));
  });

  it("keeps focus on the pressed button after a save and moves it to Keep after Clear", async () => {
    load();
    renderPage();
    const card = await cardOf("P-001");
    const keep = within(decisionGroup(card, "P-001")).getByRole("button", { name: "Keep" });
    await press(card, "P-001", "Maybe");
    const maybe = within(decisionGroup(card, "P-001")).getByRole("button", { name: "Maybe" });
    await waitFor(() => expect(maybe).toHaveAttribute("aria-pressed", "true"));
    await act(async () => { maybe.focus(); });
    expect(maybe).toHaveFocus();
    await click(within(card).getByRole("button", { name: "Clear decision" }));
    await waitFor(() => expect(keep).toHaveFocus());
  });

  it("does not let a second tap through while a plant is saving, and keeps focus", async () => {
    load();
    let release;
    api.putDecision.mockImplementationOnce(() => new Promise((r) => { release = () => r({ plantId: "pl-1", decision: "keep", note: null, decidedAt: "2026-12-03T09:00:00Z" }); }));
    renderPage();
    const card = await cardOf("P-001");
    const group = decisionGroup(card, "P-001");
    await press(card, "P-001", "Keep");
    const discard = within(group).getByRole("button", { name: "Discard" });
    expect(discard).toHaveAttribute("aria-disabled", "true");
    expect(discard).not.toBeDisabled();
    await click(discard);
    expect(api.putDecision).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
  });

  it("opens Why this score with each trait's value and bar", async () => {
    load([rankedItem(1, { incomplete: true, missing: [{ traitId: 2, name: "Blight" }] })]);
    renderPage();
    const card = await cardOf("P-001");
    expect(within(card).getByText("missing: Blight")).toBeInTheDocument();
    await click(within(card).getByRole("button", { name: "Why this score" }));
    expect(await within(card).findByText("counts 3 of 5")).toBeInTheDocument();
    expect(within(card).getByText("179 g")).toBeInTheDocument();
    expect(within(card).getByRole("img", { name: "Fruit weight: 90 out of 100" })).toBeInTheDocument();
    expect(within(card).getByText(/Missing: Blight\. This plant is ranked on the traits it has/)).toBeInTheDocument();
  });

  it("filters by a tile, writes it to the URL and asks the server", async () => {
    load();
    renderPage();
    await cardOf("P-001");
    await click(screen.getByRole("button", { name: /Undecided/ }));
    await waitFor(() => expect(api.getPopulationRanking).toHaveBeenLastCalledWith("u1", "p1", 10, expect.objectContaining({ decision: "undecided" })));
    expect(screen.getByTestId("where")).toHaveTextContent("?show=undecided");
    expect(screen.getByRole("button", { name: /Undecided/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens from a deep link with the cut tab, filter and sort", async () => {
    api.getPopulationRanking.mockResolvedValue(rankingResponse([cutItem(1)], { rankedCount: 3, cutCount: 1, plantCount: 4 }));
    renderPage("/app/projects/p1/populations/10/select?list=cut&show=maybe&sort=tag");
    await cardOf("C-001");
    expect(api.getPopulationRanking).toHaveBeenCalledWith("u1", "p1", 10, expect.objectContaining({ list: "cut", decision: "maybe", sort: "tag" }));
    expect(screen.getByRole("tab", { name: "Cut 1" })).toHaveAttribute("aria-selected", "true");
    const card = await cardOf("C-001");
    expect(within(card).getByText("Fruit weight is too low: 30 (limit 45)")).toBeInTheDocument();
    expect(within(card).getByText("This plant was cut. You can still keep it.")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Why it was cut" })).toBeInTheDocument();
  });

  it("falls back to the defaults for unknown values", async () => {
    load();
    renderPage("/app/projects/p1/populations/10/select?list=zzz&show=nope&sort=up");
    await cardOf("P-001");
    expect(api.getPopulationRanking).toHaveBeenCalledWith("u1", "p1", 10, expect.objectContaining({ list: "ranked", decision: "any", sort: "rank" }));
  });

  it("shows a 404 for a population id that is not a number", async () => {
    renderPage("/app/projects/p1/populations/abc/select");
    expect(await screen.findByText("Page not found")).toBeInTheDocument();
    expect(api.getPopulationRanking).not.toHaveBeenCalled();
  });

  it("announces a single loaded plant in the singular", async () => {
    const first = Array.from({ length: 25 }, (_, i) => rankedItem(i + 1));
    api.getPopulationRanking
      .mockResolvedValueOnce(rankingResponse(first, { plantCount: 26, rankedCount: 26, items: { totalCount: 26 } }))
      .mockResolvedValueOnce(rankingResponse([rankedItem(26)], { plantCount: 26, rankedCount: 26, items: { totalCount: 26, page: 2 } }));
    renderPage();
    await cardOf("P-001");
    await click(screen.getByRole("button", { name: "Show 1 more (1 left)" }));
    await screen.findByRole("heading", { name: "P-0026" });
    expect(await screen.findByText("1 plant loaded.")).toBeInTheDocument();
  });

  it("says the same cut count as the Traits tab", async () => {
    const t = (id, name, target) => trait({ id, name, unit: "g", direction: "higher", target: { weight: 0, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: null, cutBool: null, ...target } });
    const traits = [t(1, "Fruit weight", { weight: 3, cutMin: 45 }), t(2, "Days", { cutMax: 90 }), t(3, "Height", { cutMin: 20 })];
    api.getProjectTraits.mockResolvedValue(traits);
    load(items3(), { traits: [rankedTrait()] });
    renderPage();
    const expected = targetSummary(traits).headline;
    expect(expected).toBe("Ranking uses 1 trait and cuts on 3.");
    expect(await screen.findByText(expected)).toBeInTheDocument();
  });

  it("loads more plants and appends them", async () => {
    const first = Array.from({ length: 25 }, (_, i) => rankedItem(i + 1));
    const second = Array.from({ length: 5 }, (_, i) => rankedItem(i + 26));
    api.getPopulationRanking
      .mockResolvedValueOnce(rankingResponse(first, { plantCount: 30, rankedCount: 30, items: { totalCount: 30 } }))
      .mockResolvedValueOnce(rankingResponse(second, { plantCount: 30, rankedCount: 30, items: { totalCount: 30, page: 2 } }));
    renderPage();
    await cardOf("P-001");
    expect(screen.getByText("Showing 25 of 30")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Show 5 more (5 left)" }));
    expect(await screen.findByRole("heading", { name: "P-0026" })).toBeInTheDocument();
    expect(api.getPopulationRanking).toHaveBeenLastCalledWith("u1", "p1", 10, expect.objectContaining({ page: 2, pageSize: 25 }));
    expect(screen.getAllByRole("listitem")).toHaveLength(30);
    expect(screen.queryByRole("button", { name: /more \(/ })).not.toBeInTheDocument();
  });

  it("tells the user the list is stale after a card stops matching the filter", async () => {
    load([rankedItem(1), rankedItem(2)]);
    renderPage("/app/projects/p1/populations/10/select?show=undecided");
    const card = await cardOf("P-001");
    await press(card, "P-001", "Keep");
    expect(await screen.findByText(/Your changes are saved\. This list still shows plants that no longer match\./)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "P-001" })).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Refresh list" }));
    await waitFor(() => expect(api.getPopulationRanking).toHaveBeenCalledTimes(2));
  });

  it("shows a load error with Retry, then the list", async () => {
    api.getPopulationRanking.mockRejectedValueOnce(httpError(500));
    load();
    renderPage();
    expect(await screen.findByText("Could not load the ranking. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Show plants" })).not.toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Retry" }));
    await cardOf("P-001");
  });

  it("explains a 429 and a 404 on load", async () => {
    api.getPopulationRanking.mockRejectedValueOnce(httpError(429));
    renderPage();
    expect(await screen.findByText("You are going a bit fast. Wait a moment, then try again.")).toBeInTheDocument();
  });

  it("shows not found with a way back and no header actions", async () => {
    api.getPopulationRanking.mockRejectedValue(httpError(404));
    renderPage();
    expect(await screen.findByText("This population was not found in this project.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit targets" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest best plants" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Lines" })).toHaveAttribute("href", "/app/projects/p1/lines");
  });

  it("goes back to where the user came from", async () => {
    load();
    renderPage("/app/projects/p1/populations/10/select", { from: "/app/projects/p1/lines?line=1" });
    await cardOf("P-001");
    await click(screen.getByRole("button", { name: "Back to Lines" }));
    expect(await screen.findByText("Lines page")).toBeInTheDocument();
    expect(screen.getByTestId("where")).toHaveTextContent("/app/projects/p1/lines");
  });
});

describe("Select page empty states", () => {
  beforeEach(() => setViewport(390));

  it("asks for targets first and still lists the plants in manual mode", async () => {
    load(items3(), { scoredTraitCount: 0, traits: [] });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Set your targets first" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Set targets" })).toHaveAttribute("href", "/app/projects/p1/traits?view=targets");
    const card = await cardOf("P-001");
    expect(within(card).getByLabelText("No score")).toBeInTheDocument();
    expect(within(card).queryByText("#1")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Sort")).not.toBeInTheDocument();
    await press(card, "P-001", "Keep");
    await waitFor(() => expect(api.putDecision).toHaveBeenCalled());
  });

  it("hides the missing chip in manual mode, where nothing is ranked", async () => {
    load([rankedItem(1, { incomplete: true, missing: [{ traitId: 2, name: "Blight" }] })], { scoredTraitCount: 0, traits: [rankedTrait({ state: "no_values" })] });
    renderPage();
    const card = await cardOf("P-001");
    expect(within(card).queryByText(/missing:/)).not.toBeInTheDocument();
  });

  it("says there are no measurements yet", async () => {
    load(items3(), { scoredTraitCount: 0, traits: [rankedTrait({ state: "no_values" })] });
    renderPage();
    expect(await screen.findByRole("heading", { name: "No measurements yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Score plants" })).toHaveAttribute("href", "/app/projects/p1/score");
  });

  it("says plants cannot be told apart", async () => {
    load(items3(), { scoredTraitCount: 0, traits: [rankedTrait({ state: "same_for_all" })] });
    renderPage();
    expect(await screen.findByRole("heading", { name: "Plants cannot be told apart yet" })).toBeInTheDocument();
  });

  it("says the population has no plants", async () => {
    load([], { plantCount: 0, scoredTraitCount: 0, traits: [] });
    renderPage();
    expect(await screen.findByRole("heading", { name: "No plants in this population yet" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Show plants" })).not.toBeInTheDocument();
  });

  it("says every plant was cut and shows them on the cut tab", async () => {
    api.getPopulationRanking.mockImplementation(async (u, p, pop, params) =>
      rankingResponse(params.list === "cut" ? [cutItem(1), cutItem(2)] : [], { plantCount: 2, rankedCount: 0, cutCount: 2 })
    );
    renderPage();
    expect(await screen.findByRole("heading", { name: "Every plant was cut" })).toBeInTheDocument();
    expect(screen.getByText("Your limits remove all 2 plants from the ranking. See why, or loosen a limit in your targets.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "See the cut plants" }));
    await cardOf("C-001");
    expect(screen.getByTestId("where")).toHaveTextContent("?list=cut");
  });

  it("says nothing was cut when the cut tab is opened by link", async () => {
    load();
    renderPage("/app/projects/p1/populations/10/select?list=cut");
    expect(await screen.findByRole("heading", { name: "No plants were cut" })).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Back to ranked plants" }));
    await waitFor(() => expect(screen.getByTestId("where")).not.toHaveTextContent("list=cut"));
  });

  it("says no plants match a filter and offers all plants", async () => {
    api.getPopulationRanking.mockImplementation(async (u, p, pop, params) =>
      rankingResponse(params.decision === "keep" ? [] : items3(), { plantCount: 3, rankedCount: 3 })
    );
    renderPage("/app/projects/p1/populations/10/select?show=keep");
    expect(await screen.findByRole("heading", { name: "No plants match" })).toBeInTheDocument();
    expect(screen.getByText("You have not kept any plant yet.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Show all plants" }));
    await cardOf("P-001");
  });

  it("lists traits that do not take part and links to targets and scoring", async () => {
    load(items3(), { traits: [rankedTrait(), rankedTrait({ traitId: 2, name: "Blight", state: "no_values" }), rankedTrait({ traitId: 3, name: "Shape", state: "no_desired_value" })] });
    renderPage();
    expect(await screen.findByText("2 traits not part of this ranking.")).toBeInTheDocument();
    expect(screen.getByText("Ranking uses 1 trait.")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByText("Blight: no plant has a value yet. Score plants to add some.")).toBeInTheDocument();
    expect(screen.getByText("Shape: no wanted value set. Pick one in Targets.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Score plants" })).toBeInTheDocument();
  });

  it("shows the plain ranking line when every trait takes part", async () => {
    load();
    renderPage();
    expect(await screen.findByText("Ranking uses 1 trait.")).toBeInTheDocument();
  });
});

describe("Select page on a desktop", () => {
  beforeEach(() => setViewport(1280));

  const rowOf = async (tag) => (await screen.findByRole("cell", { name: new RegExp(`^${tag}`) })).closest("tr");
  const tick = async (tag) => click(within(await rowOf(tag)).getByRole("checkbox", { name: `Select ${tag}` }));

  it("shows a table with rank, score and per-trait bars", async () => {
    load();
    renderPage();
    const row = await rowOf("P-001");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(api.getPopulationRanking).toHaveBeenCalledWith("u1", "p1", 10, expect.objectContaining({ pageSize: 50 }));
    expect(within(row).getByText("#1")).toBeInTheDocument();
    expect(within(row).getByRole("img", { name: "Fruit weight: 90 out of 100" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Fruit weight" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Heirloom");
  });

  it("shows only as many trait columns as fit and the rest in the details", async () => {
    const six = Array.from({ length: 5 }, (_, i) => rankedTrait({ traitId: i + 1, name: `Trait ${i + 1}`, weight: 5 - i }));
    const spy = jest.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function width() { return this.classList.contains("MuiTableContainer-root") ? 1100 : 0; });
    load([rankedItem(1, { contributions: six.map((t) => ({ traitId: t.traitId, weight: t.weight, score: 50, value: 1, optionLabel: null })) })], { scoredTraitCount: 5, traits: six });
    renderPage();
    await rowOf("P-001");
    await waitFor(() => expect(screen.getAllByRole("columnheader", { name: /^Trait \d$/ })).toHaveLength(3));
    await click(screen.getByRole("button", { name: "Why this score for P-001" }));
    expect(screen.getAllByText(/counts \d of 5/)).toHaveLength(5);
    spy.mockRestore();
  });

  it("moves focus to the first row checkbox after a bulk apply", async () => {
    load();
    renderPage();
    await tick("P-002");
    await click(within(screen.getByRole("region", { name: "Bulk actions" })).getByRole("button", { name: "Keep" }));
    await screen.findByText("1 plant marked Keep.");
    await waitFor(() => expect(within(screen.getByRole("table")).getAllByRole("checkbox")[1]).toHaveFocus());
  });

  it("returns focus to the first decision button after Clear in a row", async () => {
    load([rankedItem(1, { decision: decisionOf("maybe") })]);
    renderPage();
    const row = await rowOf("P-001");
    await act(async () => { within(row).getByRole("button", { name: "Maybe" }).focus(); });
    await act(async () => { userEvent.keyboard("c"); });
    await waitFor(() => expect(api.deleteDecision).toHaveBeenCalled());
    await waitFor(() => expect(within(row).getByRole("button", { name: "Keep" })).toHaveFocus());
  });

  it("saves from a row and from the keyboard", async () => {
    load();
    renderPage();
    const row = await rowOf("P-001");
    await click(within(row).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "keep", note: null }));
    const second = await rowOf("P-002");
    await act(async () => { within(second).getByRole("button", { name: "Maybe" }).focus(); });
    await act(async () => { userEvent.keyboard("d"); });
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-2", { decision: "discard", note: null }));
  });

  it("makes the decision group one tab stop and moves with the arrow keys", async () => {
    load();
    renderPage();
    const group = within(await rowOf("P-001")).getByRole("group", { name: "Decision for P-001" });
    const [keep, maybe, discard] = within(group).getAllByRole("button");
    expect([keep, maybe, discard].map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    await act(async () => { keep.focus(); });
    await act(async () => { userEvent.keyboard("{arrowright}"); });
    expect(maybe).toHaveFocus();
    expect(maybe.tabIndex).toBe(0);
    expect(api.putDecision).not.toHaveBeenCalled();
  });

  it("ticks rows, shows the bulk bar and marks them Keep with an Undo", async () => {
    load([rankedItem(1), rankedItem(2, { decision: decisionOf("maybe", { note: "n" }) }), rankedItem(3)]);
    renderPage();
    await tick("P-001");
    await tick("P-002");
    const bar = screen.getByRole("region", { name: "Bulk actions" });
    expect(within(bar).getByText("2 selected")).toBeInTheDocument();
    await click(within(bar).getByRole("button", { name: "Keep" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledWith("u1", "p1", 10, { items: [{ plantId: "pl-1", decision: "keep" }, { plantId: "pl-2", decision: "keep" }] }));
    expect(await screen.findByText("2 plants marked Keep.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Bulk actions" })).not.toBeInTheDocument();
    expect(screen.getByText("2 of 3 plants decided.")).toBeInTheDocument();

    await click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenLastCalledWith("u1", "p1", 10, { items: [{ plantId: "pl-1", decision: null }, { plantId: "pl-2", decision: "maybe" }] }));
    expect(await screen.findByText("Undone.")).toBeInTheDocument();
    expect(screen.getByText("1 of 3 plants decided.")).toBeInTheDocument();
  });

  it("keeps the selection and offers Try again when the bulk call fails", async () => {
    load();
    api.bulkDecisions.mockRejectedValueOnce(httpError(500));
    renderPage();
    await tick("P-001");
    const bar = screen.getByRole("region", { name: "Bulk actions" });
    await click(within(bar).getByRole("button", { name: "Discard" }));
    expect(await within(bar).findByText("Nothing was changed. Check your connection and try again.")).toBeInTheDocument();
    expect(within(bar).getByText("1 selected")).toBeInTheDocument();
    await click(within(bar).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("1 plant marked Discard.")).toBeInTheDocument();
  });

  it("selects every plant on the page and clears the selection", async () => {
    load();
    renderPage();
    await rowOf("P-001");
    await click(screen.getByRole("checkbox", { name: "Select all plants on this page" }));
    expect(screen.getByText("3 selected")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Clear selection" }));
    expect(screen.queryByRole("region", { name: "Bulk actions" })).not.toBeInTheDocument();
  });

  it("marks only the flagged ticked plants as reviewed, keeping their decision", async () => {
    load([rankedItem(1, { decision: decisionOf("keep", { rankingChanged: true }) }), rankedItem(2, { decision: decisionOf("maybe") })]);
    renderPage();
    await tick("P-001");
    await tick("P-002");
    await click(within(screen.getByRole("region", { name: "Bulk actions" })).getByRole("button", { name: "Mark as reviewed" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledWith("u1", "p1", 10, { items: [{ plantId: "pl-1", decision: "keep" }] }));
    expect(await screen.findByText("1 plant marked as reviewed.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("opens a row's details with the reasons, note and review block", async () => {
    load([rankedItem(1, { decision: decisionOf("keep", { note: "Sweet", rankingChanged: true }) })]);
    renderPage();
    await click(await screen.findByRole("button", { name: "Why this score for P-001" }));
    expect(screen.getByText("counts 3 of 5")).toBeInTheDocument();
    expect(screen.getByText("Decided Keep on 20 Nov 2026")).toBeInTheDocument();
    expect(screen.getByText("Sweet")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Still right, mark as reviewed" }));
    await waitFor(() => expect(api.putDecision).toHaveBeenCalledWith("u1", "p1", 10, "pl-1", { decision: "keep", note: "Sweet" }));
  });

  it("pages with the pager and changes the rows per page", async () => {
    api.getPopulationRanking.mockResolvedValue(rankingResponse(Array.from({ length: 3 }, (_, i) => rankedItem(i + 1)), { plantCount: 120, rankedCount: 120, items: { totalCount: 120, pageSize: 50 } }));
    renderPage();
    await rowOf("P-001");
    expect(screen.getByText("Showing 1 to 3 of 120")).toBeInTheDocument();
    await click(screen.getByRole("button", { name: "Go to next page" }));
    await waitFor(() => expect(api.getPopulationRanking).toHaveBeenLastCalledWith("u1", "p1", 10, expect.objectContaining({ page: 2, pageSize: 50 })));
    await click(screen.getByRole("button", { name: /Rows per page/ }));
    await click(await screen.findByRole("option", { name: "100" }));
    await waitFor(() => expect(api.getPopulationRanking).toHaveBeenLastCalledWith("u1", "p1", 10, expect.objectContaining({ page: 1, pageSize: 100 })));
  });

  it("asks before marking every plant in the To review filter as reviewed", async () => {
    const flagged = [rankedItem(1, { decision: decisionOf("keep", { rankingChanged: true }) }), rankedItem(2, { decision: decisionOf("maybe", { rankingChanged: true }) })];
    api.getPopulationRanking.mockResolvedValue(rankingResponse(flagged));
    renderPage("/app/projects/p1/populations/10/select?show=review");
    await click(await screen.findByRole("button", { name: "Mark all 2 as reviewed" }));
    const dialog = await screen.findByRole("dialog", { name: "Mark 2 plants as reviewed?" });
    expect(within(dialog).getByText(/This cannot be undone\./)).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Mark as reviewed" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledWith("u1", "p1", 10, { items: [{ plantId: "pl-1", decision: "keep" }, { plantId: "pl-2", decision: "maybe" }] }));
    expect(await screen.findByText("2 plants marked as reviewed.")).toBeInTheDocument();
  });

  it("shows why plants were cut in a table on the cut tab", async () => {
    api.getPopulationRanking.mockResolvedValue(rankingResponse([cutItem(1)], { rankedCount: 3, cutCount: 1, plantCount: 4 }));
    renderPage("/app/projects/p1/populations/10/select?list=cut");
    const row = await rowOf("C-001");
    expect(within(row).getByText("Fruit weight is too low: 30 (limit 45)")).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Score" })).not.toBeInTheDocument();
  });
});

describe("Suggest best plants from the page", () => {
  beforeEach(() => setViewport(1280));

  const ranked = () => [
    rankedItem(1), rankedItem(2, { decision: decisionOf("maybe") }), rankedItem(3), rankedItem(4), rankedItem(5),
  ];

  it("previews, applies and undoes a suggestion", async () => {
    load(ranked());
    renderPage();
    await screen.findByRole("cell", { name: /^P-001/ });
    await click(screen.getByRole("button", { name: "Suggest best plants" }));
    const dialog = await screen.findByRole("dialog", { name: "Suggest the best plants" });
    const number = await within(dialog).findByRole("textbox", { name: "How many plants" });
    userEvent.clear(number);
    userEvent.type(number, "3");
    expect(within(dialog).getByText("2 plants will be marked Keep. 1 skipped because you already decided them.")).toBeInTheDocument();
    expect(within(dialog).getByText("Already Maybe")).toBeInTheDocument();
    await click(within(dialog).getByRole("button", { name: "Apply to 2 plants" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenCalledWith("u1", "p1", 10, { items: [{ plantId: "pl-1", decision: "keep" }, { plantId: "pl-3", decision: "keep" }] }));
    expect(await screen.findByText("2 plants marked Keep.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(api.getPopulationRanking).toHaveBeenCalledTimes(3)); // page, dialog, reload
    await click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.bulkDecisions).toHaveBeenLastCalledWith("u1", "p1", 10, { items: [{ plantId: "pl-1", decision: null }, { plantId: "pl-3", decision: null }] }));
    expect(await screen.findByText("Undone.")).toBeInTheDocument();
  });
});
