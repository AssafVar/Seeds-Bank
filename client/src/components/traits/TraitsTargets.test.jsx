import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, Route, Routes } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import TraitsSection from "./TraitsSection.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getProjectTraits", "createTrait", "updateTrait", "deleteTrait", "setTraitTarget"])
);

jest.setTimeout(30000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const tree = (
  <Routes>
    <Route path="/app/projects/:projectId" element={<Outlet context={{ userId: "u1", projectId: "p1" }} />}>
      <Route path="traits" element={<TraitsSection />} />
    </Route>
  </Routes>
);
const renderTraits = (route = "/app/projects/p1/traits") => renderWithProviders(tree, { authValue, route });

const target = (over = {}) => ({ weight: 0, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: null, cutBool: null, updatedAt: null, ...over });
const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600, target: target() });
const vigour = trait({
  id: 2,
  name: "Vigour",
  type: "scale",
  unit: null,
  direction: "none",
  displayOrder: 20,
  options: [
    { id: 11, label: "Weak", position: 1 },
    { id: 12, label: "Average", position: 2 },
    { id: 13, label: "Strong", position: 3 },
  ],
  target: target(),
});
const colour = trait({
  id: 3,
  name: "Fruit colour",
  type: "category",
  unit: null,
  direction: null,
  displayOrder: 30,
  options: [
    { id: 21, label: "Red", position: 1 },
    { id: 22, label: "Pink", position: 2 },
  ],
  target: target(),
});
const note = trait({ id: 5, name: "Remark", type: "text", unit: null, direction: null, displayOrder: 50, target: target() });

const loaded = (list) => api.getProjectTraits.mockResolvedValue(list);
const httpError = (status, data) => ({ response: { status, data } });
const withTarget = (t, over, extra = {}) => ({ ...t, ...extra, target: { ...t.target, ...over } });

beforeEach(() => {
  jest.resetAllMocks();
});

describe("Targets on a phone card", () => {
  beforeEach(() => setViewport(390));

  const cardOf = async (name) => {
    const list = await screen.findByRole("list", { name: "Traits" });
    return within(list).getAllByRole("listitem").find((li) => within(li).queryByText(name, { selector: "p" }));
  };
  const openPanel = async (name) => {
    const card = await cardOf(name);
    userEvent.click(within(card).getByRole("button", { name: new RegExp(`^Set target for ${name}`) }));
    return { card, panel: within(card).getByRole("group", { name: `Target for ${name}` }) };
  };

  it("shows the status, the summary line and an empty-state summary", async () => {
    loaded([withTarget(weight, { weight: 4, cutMin: 45 }), vigour, note]);
    renderTraits();

    const card = await cardOf("Fruit weight");
    expect(within(card).getAllByText(/Counts 4 of 5/)).toHaveLength(1);
    expect(within(card).getByText("Higher is better · Cut below 45 g")).toBeInTheDocument();
    expect(screen.getByText("Ranking uses 1 trait and cuts on 1.")).toBeInTheDocument();
    expect(screen.getByText("One set of targets for the whole project. Every population is ranked against it.")).toBeInTheDocument();
    expect(within(await cardOf("Vigour")).getAllByText("Not used")).toHaveLength(1);
    expect(within(await cardOf("Remark")).getAllByText("Notes only")).toHaveLength(1);
  });

  it("says nothing is set when no trait has a target", async () => {
    loaded([weight]);
    renderTraits();
    expect(await screen.findByText(/^No targets yet\./)).toBeInTheDocument();
  });

  it("saves a weight and a limit with one PUT, then offers Undo that restores the old target", async () => {
    loaded([weight]);
    const saved = withTarget(weight, { weight: 4, cutMin: 45 });
    api.setTraitTarget.mockResolvedValueOnce(saved).mockResolvedValueOnce(weight);
    renderTraits();

    const { card, panel } = await openPanel("Fruit weight");
    expect(within(panel).getByRole("button", { name: "Save target" })).toBeDisabled();
    userEvent.click(within(panel).getByRole("radio", { name: "4" }));
    userEvent.type(within(panel).getByLabelText("Cut if below"), "45");
    expect(within(card).getByText("Unsaved")).toBeInTheDocument();
    expect(within(panel).getByRole("radio", { name: "4" })).toHaveAttribute("aria-checked", "true");
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    await waitFor(() =>
      expect(api.setTraitTarget).toHaveBeenCalledWith("u1", "p1", 1, { weight: 4, desiredOptionId: null, cutMin: 45, cutMax: null, cutOptionId: null, cutBool: null })
    );
    expect(api.updateTrait).not.toHaveBeenCalled();
    expect(await screen.findByText("Target for “Fruit weight” saved.")).toBeInTheDocument();
    expect(within(card).queryByText("Unsaved")).not.toBeInTheDocument();
    expect(within(card).getByText("Higher is better · Cut below 45 g")).toBeInTheDocument();
    await waitFor(() => expect(within(card).getByRole("button", { name: /^Set target for/ })).toHaveFocus());

    userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(api.setTraitTarget).toHaveBeenLastCalledWith("u1", "p1", 1, { weight: 0, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: null, cutBool: null })
    );
    expect(await screen.findByText("Target for “Fruit weight” restored.")).toBeInTheDocument();
    expect(within(card).getAllByText("Not used")).toHaveLength(1);
  });

  it("Cancel throws the draft away", async () => {
    loaded([weight]);
    renderTraits();
    const { card, panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "3" }));
    expect(within(card).getByText("Unsaved")).toBeInTheDocument();
    userEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(within(card).queryByText("Unsaved")).not.toBeInTheDocument();
    expect(api.setTraitTarget).not.toHaveBeenCalled();
    userEvent.click(within(card).getByRole("button", { name: /^Set target for/ }));
    expect(within(card).getByRole("radio", { name: "0" })).toHaveAttribute("aria-checked", "true");
  });

  it("keeps the draft when the panel is collapsed", async () => {
    loaded([weight]);
    renderTraits();
    const { card, panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "2" }));
    userEvent.click(within(card).getByRole("button", { name: /^Hide target for/ }));
    expect(within(card).getByText("Unsaved")).toBeInTheDocument();
    userEvent.click(within(card).getByRole("button", { name: /^Set target for/ }));
    expect(within(card).getByRole("radio", { name: "2" })).toHaveAttribute("aria-checked", "true");
  });

  it("moves between weights with the arrow keys", async () => {
    loaded([weight]);
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "2" }));
    userEvent.keyboard("{arrowright}");
    expect(within(panel).getByRole("radio", { name: "3" })).toHaveAttribute("aria-checked", "true");
  });

  it("blocks Save when the lowest limit is above the highest and explains why", async () => {
    loaded([weight]);
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.type(within(panel).getByLabelText("Cut if below"), "80");
    userEvent.type(within(panel).getByLabelText("Cut if above"), "20");
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    expect(await within(panel).findAllByText("The lowest allowed value cannot be higher than the highest.")).toHaveLength(2);
    expect(within(panel).getByLabelText("Cut if below")).toHaveAttribute("aria-invalid", "true");
    expect(within(panel).getByLabelText("Cut if below")).toHaveFocus();
    expect(api.setTraitTarget).not.toHaveBeenCalled();
  });

  it("warns, without blocking, about a limit outside the trait's own range", async () => {
    loaded([weight]);
    api.setTraitTarget.mockResolvedValue(withTarget(weight, { cutMax: 900 }));
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.type(within(panel).getByLabelText("Cut if above"), "900");
    expect(within(panel).getByText("Fruit weight is recorded between 5 and 600 g. This limit is outside that range.")).toBeInTheDocument();
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));
    await waitFor(() => expect(api.setTraitTarget).toHaveBeenCalled());
  });

  it("shows a server 400 on the fields and keeps the draft", async () => {
    loaded([weight]);
    api.setTraitTarget.mockRejectedValue(httpError(400, { message: "Cut min is above cut max.", field: "cutMin", code: "invalid_input" }));
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.type(within(panel).getByLabelText("Cut if below"), "30");
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    expect(await within(panel).findAllByText("The lowest allowed value cannot be higher than the highest.")).not.toHaveLength(0);
    expect(within(panel).getByLabelText("Cut if below")).toHaveValue("30");
    expect(within(panel).getByRole("button", { name: "Save target" })).toBeEnabled();
  });

  it("shows a network failure in the panel, with the changes still there", async () => {
    loaded([weight]);
    api.setTraitTarget.mockRejectedValue(new Error("Network Error"));
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "5" }));
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    const alert = await within(panel).findByRole("alert");
    expect(alert).toHaveTextContent("Could not save the target. Check your connection and try again. Your changes are still here.");
    expect(within(panel).getByRole("radio", { name: "5" })).toHaveAttribute("aria-checked", "true");
  });

  it("explains a 429 and a 403", async () => {
    loaded([weight]);
    api.setTraitTarget.mockRejectedValueOnce(httpError(429, null)).mockRejectedValueOnce(httpError(403, null));
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "1" }));
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));
    expect(await within(panel).findByText(/^Too many changes at once/)).toBeInTheDocument();
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));
    expect(await within(panel).findByText("You do not have permission to change traits in this project.")).toBeInTheDocument();
  });

  it("refreshes the list when the trait is gone", async () => {
    loaded([weight]);
    api.setTraitTarget.mockRejectedValue(httpError(404, null));
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "1" }));
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));
    expect(await screen.findByText("That trait no longer exists. The list was refreshed.")).toBeInTheDocument();
    await waitFor(() => expect(api.getProjectTraits).toHaveBeenCalledTimes(2));
  });

  it("saves a changed direction through the trait PUT first, then the target", async () => {
    loaded([vigour]);
    const withDirection = { ...vigour, direction: "higher" };
    api.updateTrait.mockResolvedValue(withDirection);
    api.setTraitTarget.mockResolvedValue(withTarget(withDirection, { weight: 3, cutOptionId: 12 }));
    renderTraits();
    const { panel } = await openPanel("Vigour");

    expect(within(panel).getByText("No direction yet. Until you pick one this trait can’t take part.")).toBeInTheDocument();
    expect(within(panel).getByLabelText("Cut plants (optional)")).toBeDisabled();
    expect(within(panel).getByText(/^Pick which way is better first/)).toBeInTheDocument();
    userEvent.click(within(panel).getByRole("radio", { name: "Higher" }));
    userEvent.click(within(panel).getByRole("radio", { name: "3" }));
    userEvent.selectOptions(within(panel).getByLabelText("Cut plants (optional)"), "Cut if worse than level 2 (Average)");
    expect(within(panel).getByText("Higher is better: plants below level 2 are cut.")).toBeInTheDocument();
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    await waitFor(() => expect(api.setTraitTarget).toHaveBeenCalled());
    expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 2, expect.objectContaining({ name: "Vigour", direction: "higher" }));
    expect(api.updateTrait.mock.invocationCallOrder[0]).toBeLessThan(api.setTraitTarget.mock.invocationCallOrder[0]);
    expect(api.setTraitTarget).toHaveBeenCalledWith("u1", "p1", 2, { weight: 3, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: 12, cutBool: null });
  });

  it("says so when the direction was saved but the target was not, and does not resend the direction", async () => {
    loaded([weight]);
    api.updateTrait.mockResolvedValue({ ...weight, direction: "lower" });
    api.setTraitTarget.mockRejectedValueOnce(new Error("Network Error")).mockResolvedValueOnce(withTarget({ ...weight, direction: "lower" }, { weight: 2 }));
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    userEvent.click(within(panel).getByRole("radio", { name: "Lower" }));
    userEvent.click(within(panel).getByRole("radio", { name: "2" }));
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    expect(await within(panel).findByText("The direction was saved, but the target was not. Try saving again.")).toBeInTheDocument();
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));
    await waitFor(() => expect(api.setTraitTarget).toHaveBeenCalledTimes(2));
    expect(api.updateTrait).toHaveBeenCalledTimes(1);
  });

  it("warns in the toast when a saved trait still cannot take part", async () => {
    loaded([vigour]);
    api.setTraitTarget.mockResolvedValue(withTarget(vigour, { weight: 3 }));
    renderTraits();
    const { card, panel } = await openPanel("Vigour");
    userEvent.click(within(panel).getByRole("radio", { name: "3" }));
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));
    expect(await screen.findByText("Target for “Vigour” saved. It will not take part until you pick a direction.")).toBeInTheDocument();
    expect(within(card).getByText("Needs a direction")).toBeInTheDocument();
    expect(screen.getByText(/1 trait needs your input to take part:/)).toBeInTheDocument();
  });

  it("announces the summary once: no alert nested in the status region", async () => {
    loaded([withTarget(colour, { weight: 2 })]);
    renderTraits();
    const names = await screen.findByRole("button", { name: "Fruit colour" });
    const region = names.closest('[role="status"]');
    expect(region).toHaveTextContent("1 trait needs your input to take part: Fruit colour.");
    expect(within(region).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("describes the wanted value and the scale limit with their helper text", async () => {
    loaded([colour, { ...vigour, direction: "higher" }]);
    renderTraits();
    const { panel } = await openPanel("Fruit colour");
    expect(within(panel).getByLabelText("Wanted Fruit colour")).toHaveAccessibleDescription("The wanted one gets full marks. Any other gets 0.");
    const second = await openPanel("Vigour");
    userEvent.selectOptions(within(second.panel).getByLabelText("Cut plants (optional)"), "Cut if worse than level 2 (Average)");
    expect(within(second.panel).getByLabelText("Cut plants (optional)")).toHaveAccessibleDescription("Higher is better: plants below level 2 are cut.");
  });

  it("keeps the live region and hidden text from stretching the page", async () => {
    loaded([weight]);
    renderTraits();
    await cardOf("Fruit weight");
    const live = screen.getAllByRole("status").find((n) => n.getAttribute("aria-live") === "polite");
    expect(live).toHaveStyle({ width: "1px", height: "1px" });
  });

  it("opens a trait's editor from the name in the summary", async () => {
    loaded([withTarget(colour, { weight: 2 })]);
    renderTraits();
    userEvent.click(await screen.findByRole("button", { name: "Fruit colour" }));
    const card = await cardOf("Fruit colour");
    expect(within(card).getByRole("button", { name: /^Hide target for/ })).toHaveFocus();
  });

  it("offers a wanted value for a category, and the cut only once one is picked", async () => {
    loaded([colour]);
    api.setTraitTarget.mockResolvedValue(withTarget(colour, { weight: 5, desiredOptionId: 22, cutOptionId: 22 }));
    renderTraits();
    const { panel } = await openPanel("Fruit colour");

    const cut = within(panel).getByRole("checkbox", { name: "Cut plants that are not the wanted value" });
    expect(cut).toBeDisabled();
    expect(within(panel).getByText("Pick a wanted value first.")).toBeInTheDocument();
    userEvent.selectOptions(within(panel).getByLabelText("Wanted Fruit colour"), "Pink");
    userEvent.click(within(panel).getByRole("checkbox", { name: "Cut plants that are not Pink" }));
    userEvent.click(within(panel).getByRole("radio", { name: "5" }));
    userEvent.click(within(panel).getByRole("button", { name: "Save target" }));

    await waitFor(() =>
      expect(api.setTraitTarget).toHaveBeenCalledWith("u1", "p1", 3, { weight: 5, desiredOptionId: 22, cutMin: null, cutMax: null, cutOptionId: 22, cutBool: null })
    );
  });

  it("explains that text has no target and offers no editor", async () => {
    loaded([note]);
    renderTraits();
    const card = await cardOf("Remark");
    expect(within(card).queryByRole("button", { name: /^Set target/ })).not.toBeInTheDocument();
    userEvent.click(within(card).getByRole("button", { name: "Why no target?" }));
    expect(within(card).getByText("Text is for notes only. It never ranks or cuts plants, so there is nothing to set.")).toBeInTheDocument();
    expect(screen.getByText(/^Only text traits so far/)).toBeInTheDocument();
  });

  it("hides the target rows while reordering", async () => {
    loaded([weight, vigour]);
    renderTraits();
    await cardOf("Fruit weight");
    userEvent.click(screen.getByRole("button", { name: "Reorder" }));
    expect(screen.queryByRole("button", { name: /^Set target/ })).not.toBeInTheDocument();
  });

  it("asks before the page is closed while a draft is unsaved", async () => {
    loaded([weight]);
    renderTraits();
    const { panel } = await openPanel("Fruit weight");
    const unsavedEvent = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(unsavedEvent()).toBe(false);
    userEvent.click(within(panel).getByRole("radio", { name: "2" }));
    expect(unsavedEvent()).toBe(true);
    userEvent.click(within(panel).getByRole("button", { name: "Cancel" }));
    expect(unsavedEvent()).toBe(false);
  });

  it("notes that archived traits are left out of ranking", async () => {
    loaded([weight, trait({ id: 6, name: "Old trait", archived: true, target: target({ weight: 3 }) })]);
    renderTraits();
    userEvent.click(await screen.findByRole("button", { name: "Archived traits (1)" }));
    expect(screen.getByText(/Archived traits are left out of ranking\. Restore one to use its target again\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Set target for Old trait/ })).not.toBeInTheDocument();
  });
});

describe("Targets grid on desktop", () => {
  beforeEach(() => setViewport(1280));

  const gridRow = (grid, name) => within(grid).getAllByRole("row").find((r) => within(r).queryByText(name, { selector: "p" }));
  const openGrid = async () => {
    userEvent.click(await screen.findByRole("button", { name: "Targets" }));
    return screen.findByRole("table", { name: "Targets" });
  };

  it("switches between Traits and Targets, and the Traits table is unchanged", async () => {
    loaded([weight, vigour, colour, note]);
    renderTraits();
    expect(await screen.findByRole("table", { name: "Traits" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Traits" })).toHaveAttribute("aria-pressed", "true");
    const grid = await openGrid();
    expect(screen.queryByRole("table", { name: "Traits" })).not.toBeInTheDocument();
    ["Trait", "Better when / wanted", "How much it counts", "Share", "Cut plants"].forEach((h) => expect(within(grid).getByRole("columnheader", { name: h })).toBeInTheDocument());
    expect(within(grid).getAllByRole("row")).toHaveLength(5);
    expect(screen.getByText("Start with the trait that matters most. Set how much it counts, from 1 to 5.")).toBeInTheDocument();
    expect(within(gridRow(grid, "Remark")).getAllByText("Notes only").length).toBeGreaterThan(0);
  });

  it("opens the Targets view from ?view=targets", async () => {
    loaded([weight]);
    renderTraits("/app/projects/p1/traits?view=targets");
    expect(await screen.findByRole("table", { name: "Targets" })).toBeInTheDocument();
  });

  it("shows a dirty row's share as unsaved, with hidden text, until it is saved", async () => {
    loaded([withTarget(weight, { weight: 3 }), withTarget(vigour, { weight: 1 }, { direction: "higher" })]);
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    const row = gridRow(grid, "Fruit weight");
    expect(within(row).getByText("Share of the ranking:", { exact: false })).toHaveStyle({ width: "1px", height: "1px" });
    userEvent.click(within(row).getByRole("radio", { name: "5" }));
    expect(within(row).queryByText("75%")).not.toBeInTheDocument();
    expect(within(row).getByText("Share of the ranking: unsaved")).toBeInTheDocument();
    expect(within(row).getByText("–")).toBeInTheDocument();
  });

  it("keeps the weight buttons on one line", async () => {
    loaded([weight]);
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    expect(within(gridRow(grid, "Fruit weight")).getByRole("radiogroup")).toHaveStyle({ flexWrap: "nowrap" });
  });

  it("shows each trait's share of the ranking", async () => {
    loaded([withTarget(weight, { weight: 3 }), withTarget(vigour, { weight: 1 }, { direction: "higher" }), colour]);
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    expect(within(gridRow(grid, "Fruit weight")).getByText("75%")).toBeInTheDocument();
    expect(within(gridRow(grid, "Vigour")).getByText("25%")).toBeInTheDocument();
    expect(within(gridRow(grid, "Fruit colour")).getByText("–")).toBeInTheDocument();
    expect(screen.queryByText("Start with the trait that matters most. Set how much it counts, from 1 to 5.")).not.toBeInTheDocument();
  });

  it("collects drafts per row and saves them one after another", async () => {
    loaded([weight, withTarget(colour, {}, {})]);
    api.setTraitTarget
      .mockResolvedValueOnce(withTarget(weight, { weight: 5 }))
      .mockResolvedValueOnce(withTarget(colour, { weight: 2, desiredOptionId: 21 }));
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });

    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    userEvent.click(within(gridRow(grid, "Fruit weight")).getByRole("radio", { name: "5" }));
    const colourRow = gridRow(grid, "Fruit colour");
    userEvent.selectOptions(within(colourRow).getByLabelText("Wanted value, Fruit colour"), "Red");
    userEvent.click(within(colourRow).getByRole("radio", { name: "2" }));

    const bar = screen.getByRole("region", { name: "Unsaved changes" });
    expect(within(bar).getByText("2 unsaved changes")).toBeInTheDocument();
    expect(within(gridRow(grid, "Fruit weight")).getByText("Unsaved")).toBeInTheDocument();
    userEvent.click(within(bar).getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(api.setTraitTarget).toHaveBeenCalledTimes(2));
    expect(api.setTraitTarget.mock.calls.map((c) => c[2])).toEqual([1, 3]);
    expect(await screen.findByText("2 targets saved.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(within(gridRow(grid, "Fruit weight")).getByText("Counts 5 of 5")).toBeInTheDocument();
  });

  it("changes the direction through the trait PUT before the target", async () => {
    loaded([weight]);
    api.updateTrait.mockResolvedValue({ ...weight, direction: "lower" });
    api.setTraitTarget.mockResolvedValue(withTarget({ ...weight, direction: "lower" }, { weight: 3 }));
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    const row = gridRow(grid, "Fruit weight");
    userEvent.selectOptions(within(row).getByLabelText("Better when, Fruit weight"), "Lower is better");
    userEvent.click(within(row).getByRole("radio", { name: "3" }));
    userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(api.setTraitTarget).toHaveBeenCalled());
    expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 1, expect.objectContaining({ direction: "lower" }));
  });

  it("keeps failed rows dirty with an inline error and cleans the rest", async () => {
    loaded([weight, vigour]);
    api.setTraitTarget
      .mockResolvedValueOnce(withTarget(weight, { weight: 4 }))
      .mockRejectedValueOnce(httpError(400, { message: "Something is off.", code: "invalid_input", field: "weight" }));
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    userEvent.click(within(gridRow(grid, "Fruit weight")).getByRole("radio", { name: "4" }));
    userEvent.click(within(gridRow(grid, "Vigour")).getByRole("radio", { name: "2" }));
    userEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("1 saved, 1 need attention.")).toBeInTheDocument();
    expect(await within(grid).findByRole("alert")).toHaveTextContent("Something is off.");
    const bar = screen.getByRole("region", { name: "Unsaved changes" });
    expect(within(bar).getByText("1 unsaved change")).toBeInTheDocument();
    expect(within(gridRow(grid, "Fruit weight")).queryByText("Unsaved")).not.toBeInTheDocument();
  });

  it("blocks a row with an invalid limit and says why", async () => {
    loaded([weight]);
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    const row = gridRow(grid, "Fruit weight");
    userEvent.type(within(row).getByLabelText("Cut if below, Fruit weight"), "90");
    userEvent.type(within(row).getByLabelText("Cut if above, Fruit weight"), "10");
    userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect((await within(grid).findAllByText("The lowest allowed value cannot be higher than the highest.")).length).toBe(2);
    expect(api.setTraitTarget).not.toHaveBeenCalled();
    expect(await screen.findByText("1 change needs attention.")).toBeInTheDocument();
  });

  it("discards every draft", async () => {
    loaded([weight, vigour]);
    renderTraits("/app/projects/p1/traits?view=targets");
    const grid = await screen.findByRole("table", { name: "Targets" });
    userEvent.click(within(gridRow(grid, "Fruit weight")).getByRole("radio", { name: "4" }));
    userEvent.click(screen.getByRole("button", { name: "Discard all" }));
    expect(screen.queryByRole("region", { name: "Unsaved changes" })).not.toBeInTheDocument();
    expect(within(gridRow(grid, "Fruit weight")).getByRole("radio", { name: "0" })).toHaveAttribute("aria-checked", "true");
  });

  it("jumps to a trait's row from the summary", async () => {
    loaded([withTarget(colour, { weight: 2 })]);
    renderTraits();
    userEvent.click(await screen.findByRole("button", { name: "Fruit colour" }));
    expect(await screen.findByRole("table", { name: "Targets" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Fruit colour", { selector: "p" })).toHaveFocus());
  });

  it("shows no view switch or summary without traits", async () => {
    loaded([]);
    renderTraits();
    expect(await screen.findByRole("heading", { name: "No traits yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Targets" })).not.toBeInTheDocument();
    expect(screen.queryByText(/^No targets yet/)).not.toBeInTheDocument();
  });

  it("ignores ?view=targets on a phone", async () => {
    setViewport(390);
    loaded([weight]);
    renderTraits("/app/projects/p1/traits?view=targets");
    expect(await screen.findByRole("list", { name: "Traits" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Targets" })).not.toBeInTheDocument();
  });
});

describe("Option-in-use guard in the trait form", () => {
  beforeEach(() => setViewport(1280));

  const openEdit = async (name) => {
    userEvent.click(await screen.findByRole("button", { name: `Edit ${name}` }));
    return screen.findByRole("dialog", { name: "Edit trait" });
  };

  it("blocks removing the wanted value, explains why, and still allows other options", async () => {
    loaded([withTarget(colour, { weight: 2, desiredOptionId: 21 })]);
    renderTraits();
    const sheet = await openEdit("Fruit colour");

    const remove = within(sheet).getByRole("button", { name: "Remove Red" });
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(within(sheet).getByText("“Red” is the wanted value for this trait. Change the target before removing it.")).toBeInTheDocument();
    userEvent.click(remove);
    expect(within(sheet).getByRole("button", { name: "Remove Red" })).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Remove Pink" })).toHaveAttribute("aria-disabled", "false");
    userEvent.click(within(sheet).getByRole("button", { name: "Remove Pink" }));
    expect(within(sheet).queryByRole("button", { name: "Remove Pink" })).not.toBeInTheDocument();
  });

  it("blocks removing the level a scale limit uses", async () => {
    loaded([withTarget({ ...vigour, direction: "higher" }, { cutOptionId: 12 })]);
    renderTraits();
    const sheet = await openEdit("Vigour");

    expect(within(sheet).getByText("“Average” is used as a limit. Change the target before removing it.")).toBeInTheDocument();
    userEvent.click(within(sheet).getByRole("button", { name: "Remove level 2" }));
    expect(within(sheet).getByLabelText("Label for level 3")).toHaveValue("Strong");
    expect(within(sheet).getByLabelText("Label for level 2")).toHaveValue("Average");
  });

  it("shows the server's option_in_use answer at the options and keeps the form open", async () => {
    loaded([colour]);
    api.updateTrait.mockRejectedValue(httpError(409, { message: "That option is a target or limit. Change the target first.", field: "options", code: "option_in_use" }));
    renderTraits();
    const sheet = await openEdit("Fruit colour");
    userEvent.click(within(sheet).getByRole("button", { name: "Remove Pink" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Save changes" }));

    expect(await within(sheet).findByText("That option is a target or limit. Change the target first.")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Edit trait" })).toBeInTheDocument();
  });
});
