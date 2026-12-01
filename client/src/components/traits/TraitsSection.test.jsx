import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Outlet, Route, Routes } from "react-router-dom";
import { buildAuthValue, renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia";
import { trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import TraitsSection from "./TraitsSection.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getProjectTraits", "createTrait", "updateTrait", "deleteTrait"])
);

jest.setTimeout(20000);

const authValue = buildAuthValue({ activeUser: { userId: "u1" } });
const tree = (
  <Routes>
    <Route path="/app/projects/:projectId" element={<Outlet context={{ userId: "u1", projectId: "p1" }} />}>
      <Route path="traits" element={<TraitsSection />} />
    </Route>
  </Routes>
);
const renderTraits = () => renderWithProviders(tree, { authValue, route: "/app/projects/p1/traits" });

const weight = trait({ id: 1, name: "Fruit weight", unit: "g", min: 5, max: 600, observationCount: 12 });
const vigour = trait({
  id: 2,
  name: "Vigour",
  type: "scale",
  unit: null,
  displayOrder: 20,
  options: [
    { id: 11, label: "Weak", position: 1 },
    { id: 12, label: "Average", position: 2 },
    { id: 13, label: "Strong", position: 3 },
  ],
  observationCount: 3,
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
});
const cracking = trait({ id: 4, name: "Cracking", type: "boolean", unit: null, direction: "lower", displayOrder: 40 });
const note = trait({ id: 5, name: "Remark", type: "text", unit: null, direction: null, displayOrder: 50 });
const old = trait({ id: 6, name: "Old trait", archived: true, displayOrder: 60, observationCount: 4 });

const loaded = (list) => api.getProjectTraits.mockResolvedValue(list);
const openAdd = async () => {
  userEvent.click(await screen.findByRole("button", { name: "Add trait" }));
  return screen.findByRole("dialog", { name: "New trait" });
};
const pick = (sheet, type) => userEvent.click(within(sheet).getByRole("radio", { name: new RegExp(`^${type}`) }));
const httpError = (status, data) => ({ response: { status, data } });

beforeEach(() => {
  jest.resetAllMocks();
  setViewport(1280);
});

describe("Traits tab: list", () => {
  it("shows a loading state, then a dense table of the project's traits", async () => {
    loaded([weight, vigour, colour, cracking, note, old]);
    renderTraits();

    expect(screen.getByRole("status", { name: "Loading traits" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Traits" });
    expect(api.getProjectTraits).toHaveBeenCalledWith("u1", "p1", { includeArchived: true });

    const row = within(table).getByRole("row", { name: /Fruit weight/ });
    expect(within(row).getByText("Number")).toBeInTheDocument();
    expect(within(row).getByText("Unit g · 5 to 600")).toBeInTheDocument();
    expect(within(row).getByText("Higher is better")).toBeInTheDocument();
    expect(within(row).getByText("12")).toBeInTheDocument();
    expect(within(table).getByText("1 Weak to 3 Strong")).toBeInTheDocument();
    expect(within(table).getByText("Red, Pink")).toBeInTheDocument();
    expect(within(table).getByText("Lower is better")).toBeInTheDocument();
    expect(within(table).queryByText("Old trait")).not.toBeInTheDocument();
  });

  it("keeps archived traits behind a toggle and restores one with a toast", async () => {
    loaded([weight, old]);
    api.updateTrait.mockResolvedValue({ ...old, archived: false });
    renderTraits();

    const toggle = await screen.findByRole("button", { name: "Archived traits (1)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    userEvent.click(toggle);
    expect(screen.getByText("4 observations kept")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Restore Old trait" }));

    await waitFor(() => expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 6, expect.objectContaining({ archived: false, name: "Old trait" })));
    expect(await screen.findByText("“Old trait” restored with its history.")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Traits" })).getByText("Old trait")).toBeInTheDocument();
  });

  it("shows the empty state with starters that open a prefilled form", async () => {
    loaded([]);
    renderTraits();

    expect(await screen.findByRole("heading", { name: "No traits yet" })).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Vigour" }));

    const sheet = await screen.findByRole("dialog", { name: "New trait" });
    expect(within(sheet).getByLabelText("Name")).toHaveValue("Vigour");
    expect(within(sheet).getByLabelText("Label for level 5")).toHaveValue("Very strong");
  });

  it("shows an error with Retry when the list cannot load", async () => {
    api.getProjectTraits.mockRejectedValueOnce(httpError(500, null));
    loaded([weight]);
    renderTraits();

    expect(await screen.findByText(/Could not load the traits/)).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table", { name: "Traits" })).toBeInTheDocument();
  });

  it("uses cards, with a Reorder toggle, on a phone", async () => {
    setViewport(390);
    loaded([weight, vigour]);
    renderTraits();

    const list = await screen.findByRole("list", { name: "Traits" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Move Vigour up" })).not.toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Reorder" }));
    expect(screen.getByRole("button", { name: "Move Vigour up" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Done reordering" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Traits tab: add", () => {
  it("adds a number trait with unit, range and direction, and shows it", async () => {
    loaded([weight]);
    api.createTrait.mockResolvedValue(trait({ id: 9, name: "Seed weight", unit: "mg", displayOrder: 20 }));
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Number");
    userEvent.type(within(sheet).getByLabelText("Name"), "Seed weight");
    userEvent.type(within(sheet).getByLabelText("Unit (optional)"), "mg");
    userEvent.type(within(sheet).getByLabelText("Minimum (optional)"), "0.5");
    userEvent.type(within(sheet).getByLabelText("Maximum (optional)"), "20");
    userEvent.click(within(sheet).getByRole("radio", { name: "Lower" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    await waitFor(() =>
      expect(api.createTrait).toHaveBeenCalledWith("u1", "p1", { name: "Seed weight", type: "number", unit: "mg", min: 0.5, max: 20, direction: "lower" })
    );
    expect(await screen.findByText("Trait “Seed weight” added. It is now a column.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "New trait" })).not.toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Traits" })).getByText("Seed weight")).toBeInTheDocument();
  });

  it("adds a scale trait from its levels, lowest first", async () => {
    loaded([]);
    api.createTrait.mockResolvedValue(vigour);
    renderTraits();
    userEvent.click(await screen.findByRole("button", { name: "Add a trait" }));

    const sheet = await screen.findByRole("dialog", { name: "New trait" });
    pick(sheet, "Scale");
    userEvent.type(within(sheet).getByLabelText("Name"), "Vigour");
    userEvent.click(within(sheet).getByRole("button", { name: "Remove level 5" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Remove level 4" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    await waitFor(() =>
      expect(api.createTrait).toHaveBeenCalledWith("u1", "p1", { name: "Vigour", type: "scale", direction: "higher", options: ["Weak", "Poor", "Average"] })
    );
  });

  it("adds a category trait from typed options, including one not yet added", async () => {
    loaded([weight]);
    api.createTrait.mockResolvedValue(colour);
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Category");
    userEvent.type(within(sheet).getByLabelText("Name"), "Fruit colour");
    userEvent.type(within(sheet).getByLabelText("New option"), "Red{enter}");
    userEvent.type(within(sheet).getByLabelText("New option"), "Pink");
    expect(within(sheet).getByRole("button", { name: "Remove Red" })).toBeInTheDocument();
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    await waitFor(() => expect(api.createTrait).toHaveBeenCalledWith("u1", "p1", { name: "Fruit colour", type: "category", options: ["Red", "Pink"] }));
  });

  it("adds a yes/no trait, sent as boolean, and a text trait", async () => {
    loaded([weight]);
    api.createTrait.mockResolvedValue(cracking);
    renderTraits();

    let sheet = await openAdd();
    pick(sheet, "Yes / No");
    userEvent.type(within(sheet).getByLabelText("Name"), "Cracking");
    userEvent.click(within(sheet).getByRole("radio", { name: "Lower" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    await waitFor(() => expect(api.createTrait).toHaveBeenLastCalledWith("u1", "p1", { name: "Cracking", type: "boolean", direction: "lower" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New trait" })).not.toBeInTheDocument());

    api.createTrait.mockResolvedValue(note);
    sheet = await openAdd();
    pick(sheet, "Short text");
    expect(within(sheet).queryByRole("radiogroup", { name: "Direction" })).not.toBeInTheDocument();
    userEvent.type(within(sheet).getByLabelText("Name"), "Remark");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    await waitFor(() => expect(api.createTrait).toHaveBeenLastCalledWith("u1", "p1", { name: "Remark", type: "text" }));
  });

  it("updates the preview as the form changes", async () => {
    loaded([weight]);
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Number");
    userEvent.type(within(sheet).getByLabelText("Name"), "Fruit width");
    userEvent.type(within(sheet).getByLabelText("Unit (optional)"), "mm");

    const preview = within(sheet).getByTestId("trait-preview");
    expect(preview).toHaveTextContent("Fruit width");
    expect(preview).toHaveTextContent("mm");
    expect(preview).toHaveAttribute("aria-hidden", "true");
  });

  it("checks the form before sending: name, range, levels and options", async () => {
    loaded([weight]);
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Number");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    const name = within(sheet).getByLabelText("Name");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(within(sheet).getByText("Give the trait a name.")).toBeInTheDocument();
    expect(name).toHaveFocus();

    userEvent.type(name, "Width");
    userEvent.type(within(sheet).getByLabelText("Minimum (optional)"), "10");
    userEvent.type(within(sheet).getByLabelText("Maximum (optional)"), "2");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    expect(within(sheet).getByLabelText("Maximum (optional)")).toHaveAttribute("aria-invalid", "true");
    expect(within(sheet).getByText("Maximum must be at least the minimum.")).toBeInTheDocument();

    userEvent.click(within(sheet).getByRole("button", { name: "Change type" }));
    pick(sheet, "Scale");
    userEvent.type(within(sheet).getByLabelText("Name"), "x");
    userEvent.clear(within(sheet).getByLabelText("Label for level 2"));
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    expect(within(sheet).getByText("Every level needs a label.")).toBeInTheDocument();

    userEvent.click(within(sheet).getByRole("button", { name: "Change type" }));
    pick(sheet, "Category");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    expect(within(sheet).getByText("Add at least 1 option.")).toBeInTheDocument();
    expect(api.createTrait).not.toHaveBeenCalled();
  });

  it("puts a name_taken answer on the name field and keeps the sheet open", async () => {
    loaded([weight]);
    api.createTrait.mockRejectedValue(httpError(409, { message: "This project already has a trait with that name.", field: "name", code: "name_taken" }));
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Short text");
    userEvent.type(within(sheet).getByLabelText("Name"), "Fruit weight");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    expect(await within(sheet).findByText("This project already has a trait with that name.")).toBeInTheDocument();
    expect(within(sheet).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(within(sheet).getByRole("button", { name: "Add trait" })).toBeEnabled();
  });

  it("reads ASP.NET validation problems and shows them on the field", async () => {
    loaded([weight]);
    api.createTrait.mockRejectedValue(httpError(400, { title: "One or more validation errors occurred.", errors: { Name: ["The field Name must be a string with a maximum length of 100."] } }));
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Short text");
    userEvent.type(within(sheet).getByLabelText("Name"), "x");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    expect(await within(sheet).findByText(/maximum length of 100/)).toBeInTheDocument();
    expect(within(sheet).getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows too_many_traits for the whole form", async () => {
    loaded([weight]);
    api.createTrait.mockRejectedValue(httpError(400, { message: "A project has at most 100 traits.", field: null, code: "too_many_traits" }));
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Short text");
    userEvent.type(within(sheet).getByLabelText("Name"), "One more");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    expect(await within(sheet).findByRole("alert")).toHaveTextContent("A project has at most 100 traits.");
  });

  it("shows a generic failure when the save cannot reach the server", async () => {
    loaded([weight]);
    api.createTrait.mockRejectedValue(new Error("Network Error"));
    renderTraits();

    const sheet = await openAdd();
    pick(sheet, "Short text");
    userEvent.type(within(sheet).getByLabelText("Name"), "Remark");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));

    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Could not save the trait. Nothing was changed.");
  });
});

describe("Traits tab: edit", () => {
  it("sends the full ordered option list: keep, relabel, add and remove", async () => {
    loaded([vigour]);
    api.updateTrait.mockResolvedValue({ ...vigour, name: "Plant vigour" });
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Edit Vigour" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit trait" });
    expect(within(sheet).getByText("The type cannot be changed.")).toBeInTheDocument();
    expect(within(sheet).queryByRole("button", { name: "Change type" })).not.toBeInTheDocument();
    userEvent.clear(within(sheet).getByLabelText("Name"));
    userEvent.type(within(sheet).getByLabelText("Name"), "Plant vigour");
    userEvent.clear(within(sheet).getByLabelText("Label for level 2"));
    userEvent.type(within(sheet).getByLabelText("Label for level 2"), "Fair");
    userEvent.click(within(sheet).getByRole("button", { name: "Remove level 3" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Add level" }));
    userEvent.type(within(sheet).getByLabelText("Label for level 3"), "Excellent");
    userEvent.click(within(sheet).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 2, {
        name: "Plant vigour",
        direction: "higher",
        options: [{ id: 11, label: "Weak" }, { id: 12, label: "Fair" }, { label: "Excellent" }],
        displayOrder: 20,
      })
    );
    expect(await screen.findByText("Trait “Plant vigour” updated.")).toBeInTheDocument();
  });

  it("edits a number trait with a cleared range", async () => {
    loaded([weight]);
    api.updateTrait.mockResolvedValue(weight);
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Edit Fruit weight" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit trait" });
    expect(within(sheet).getByLabelText("Minimum (optional)")).toHaveValue("5");
    userEvent.clear(within(sheet).getByLabelText("Minimum (optional)"));
    userEvent.click(within(sheet).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 1, { name: "Fruit weight", unit: "g", min: null, max: 600, direction: "higher", displayOrder: 10 })
    );
  });

  it("shows option_in_use on the options and keeps the sheet open", async () => {
    loaded([colour]);
    api.updateTrait.mockRejectedValue(httpError(409, { message: "An option that observations use cannot be removed.", field: "options", code: "option_in_use" }));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Edit Fruit colour" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit trait" });
    userEvent.click(within(sheet).getByRole("button", { name: "Remove Pink" }));
    userEvent.click(within(sheet).getByRole("button", { name: "Save changes" }));

    expect(await within(sheet).findByText("An option that observations use cannot be removed.")).toBeInTheDocument();
    expect(within(sheet).getByLabelText("New option")).toHaveAttribute("aria-invalid", "true");
  });

  it("keeps the sheet open with a message when the trait is gone (404)", async () => {
    loaded([weight]);
    api.updateTrait.mockRejectedValue(httpError(404, undefined));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Edit Fruit weight" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit trait" });
    userEvent.click(within(sheet).getByRole("button", { name: "Save changes" }));

    expect(await within(sheet).findByRole("alert")).toHaveTextContent("Could not save the trait");
  });
});

describe("Traits tab: focus", () => {
  it("returns focus to Add trait after Cancel, Esc and a save", async () => {
    loaded([weight]);
    api.createTrait.mockResolvedValue(note);
    renderTraits();

    const add = await screen.findByRole("button", { name: "Add trait" });
    userEvent.click(add);
    let sheet = await screen.findByRole("dialog", { name: "New trait" });
    userEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New trait" })).not.toBeInTheDocument());
    await waitFor(() => expect(add).toHaveFocus());

    userEvent.click(add);
    await screen.findByRole("dialog", { name: "New trait" });
    userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New trait" })).not.toBeInTheDocument());
    await waitFor(() => expect(add).toHaveFocus());

    userEvent.click(add);
    sheet = await screen.findByRole("dialog", { name: "New trait" });
    pick(sheet, "Short text");
    userEvent.type(within(sheet).getByLabelText("Name"), "Remark");
    userEvent.click(within(sheet).getByRole("button", { name: "Add trait" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New trait" })).not.toBeInTheDocument());
    await waitFor(() => expect(add).toHaveFocus());
  });

  it("returns focus to the row's Edit button after closing or saving", async () => {
    loaded([weight, vigour]);
    api.updateTrait.mockResolvedValue(weight);
    renderTraits();

    const edit = await screen.findByRole("button", { name: "Edit Fruit weight" });
    userEvent.click(edit);
    await screen.findByRole("dialog", { name: "Edit trait" });
    userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit trait" })).not.toBeInTheDocument());
    await waitFor(() => expect(edit).toHaveFocus());

    userEvent.click(edit);
    const sheet = await screen.findByRole("dialog", { name: "Edit trait" });
    userEvent.click(within(sheet).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit trait" })).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole("button", { name: "Edit Fruit weight" })).toHaveFocus());
  });
});

describe("Traits tab: reorder", () => {
  it("swaps the display order of two neighbours", async () => {
    loaded([weight, vigour, colour]);
    api.updateTrait.mockImplementation(async (u, p, id, body) => ({ ...[weight, vigour, colour].find((t) => t.id === id), displayOrder: body.displayOrder }));
    renderTraits();

    expect(await screen.findByRole("button", { name: "Move Fruit weight up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Fruit colour down" })).toBeDisabled();
    userEvent.click(screen.getByRole("button", { name: "Move Vigour up" }));

    await waitFor(() => expect(api.updateTrait).toHaveBeenCalledTimes(2));
    expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 2, expect.objectContaining({ displayOrder: 10, name: "Vigour" }));
    expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 1, expect.objectContaining({ displayOrder: 20, name: "Fruit weight" }));
    expect(await screen.findByText("Vigour moved to position 1")).toBeInTheDocument();
    expect(screen.getByText("Vigour moved to position 1").closest("[role=status]")).toHaveAttribute("aria-live", "polite");
    await waitFor(() => {
      const rows = within(screen.getByRole("table", { name: "Traits" })).getAllByRole("row");
      expect(rows[1]).toHaveTextContent("Vigour");
      expect(rows[2]).toHaveTextContent("Fruit weight");
    });
  });

  it("breaks a tie in the display order with the fewest changes", async () => {
    const a = trait({ id: 1, name: "A", displayOrder: 10 });
    const b = trait({ id: 2, name: "B", displayOrder: 10 });
    loaded([a, b]);
    api.updateTrait.mockImplementation(async (u, p, id, body) => ({ ...(id === 1 ? a : b), displayOrder: body.displayOrder }));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Move B up" }));

    await waitFor(() => expect(api.updateTrait).toHaveBeenCalled());
    // B keeps 10 and moves ahead of A (ties break by id); only A needs a new number.
    expect(api.updateTrait).toHaveBeenCalledTimes(1);
    expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 1, expect.objectContaining({ displayOrder: 20 }));
    await waitFor(() => expect(within(screen.getByRole("table", { name: "Traits" })).getAllByRole("row")[1]).toHaveTextContent("B"));
  });

  it("reports a failed move and reloads the list", async () => {
    loaded([weight, vigour]);
    api.updateTrait.mockRejectedValue(httpError(500, null));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Move Vigour up" }));

    expect(await screen.findByText("Could not change the order. Nothing was changed.")).toBeInTheDocument();
    await waitFor(() => expect(api.getProjectTraits).toHaveBeenCalledTimes(2));
  });
});

describe("Traits tab: archive and delete", () => {
  it("offers archive first for a trait with observations, and Undo restores it", async () => {
    loaded([weight, vigour]);
    api.updateTrait.mockImplementation(async (u, p, id, body) => ({ ...weight, archived: body.archived }));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Archive or delete Fruit weight" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Remove “Fruit weight”?" });
    expect(within(dialog).getByRole("radio", { name: /Archive/ })).toBeChecked();
    expect(within(dialog).getByText("12 observations", { selector: "b" })).toBeInTheDocument();
    userEvent.click(within(dialog).getByRole("button", { name: "Archive trait" }));

    await waitFor(() => expect(api.updateTrait).toHaveBeenCalledWith("u1", "p1", 1, expect.objectContaining({ archived: true, name: "Fruit weight", unit: "g" })));
    expect(await screen.findByText("“Fruit weight” archived. History is kept.")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Traits" })).queryByText("Fruit weight")).not.toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.updateTrait).toHaveBeenLastCalledWith("u1", "p1", 1, expect.objectContaining({ archived: false })));
    expect(await screen.findByText("“Fruit weight” restored.")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Traits" })).getByText("Fruit weight")).toBeInTheDocument();
  });

  it("deletes a trait with no observations after one confirmation, without confirm=true", async () => {
    loaded([weight, colour]);
    api.deleteTrait.mockResolvedValue({ observationsDeleted: 0 });
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Archive or delete Fruit colour" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete “Fruit colour”?" });
    expect(within(dialog).getByText(/no observations, so nothing is lost/)).toBeInTheDocument();
    userEvent.click(within(dialog).getByRole("button", { name: "Delete trait" }));

    await waitFor(() => expect(api.deleteTrait).toHaveBeenCalledWith("u1", "p1", 3, { confirm: false }));
    expect(await screen.findByText("“Fruit colour” deleted.")).toBeInTheDocument();
    expect(within(screen.getByRole("table", { name: "Traits" })).queryByText("Fruit colour")).not.toBeInTheDocument();
  });

  it("deletes observations for good only after the trait name is typed", async () => {
    loaded([weight]);
    api.deleteTrait.mockResolvedValue({ observationsDeleted: 12 });
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Archive or delete Fruit weight" }));
    const dialog = await screen.findByRole("alertdialog");
    userEvent.click(within(dialog).getByRole("radio", { name: /Delete permanently/ }));
    expect(within(dialog).getByText(/This cannot be undone/)).toBeInTheDocument();
    const go = within(dialog).getByRole("button", { name: "Delete trait and 12 observations" });
    expect(go).toBeDisabled();
    userEvent.type(within(dialog).getByLabelText("Type the trait name to confirm"), "fruit wei");
    expect(go).toBeDisabled();
    userEvent.type(within(dialog).getByLabelText("Type the trait name to confirm"), "ght");
    expect(go).toBeEnabled();
    userEvent.click(go);

    await waitFor(() => expect(api.deleteTrait).toHaveBeenCalledWith("u1", "p1", 1, { confirm: true }));
    expect(await screen.findByText("“Fruit weight” and 12 observations deleted.")).toBeInTheDocument();
  });

  it("deletes an archived trait through the archived list", async () => {
    loaded([weight, old]);
    api.deleteTrait.mockResolvedValue({ observationsDeleted: 4 });
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Archived traits (1)" }));
    userEvent.click(screen.getByRole("button", { name: "Delete Old trait" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).queryByRole("radio", { name: /Archive/ })).not.toBeInTheDocument();
    userEvent.type(within(dialog).getByLabelText("Type the trait name to confirm"), "Old trait");
    userEvent.click(within(dialog).getByRole("button", { name: "Delete trait and 4 observations" }));

    await waitFor(() => expect(api.deleteTrait).toHaveBeenCalledWith("u1", "p1", 6, { confirm: true }));
  });

  it("switches to the archive-or-delete choice when observations arrived since the list loaded", async () => {
    loaded([colour]);
    api.deleteTrait.mockRejectedValue(httpError(409, { message: "This trait has observations.", field: null, code: "has_observations", observationCount: 7 }));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Archive or delete Fruit colour" }));
    userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete trait" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Remove “Fruit colour”?" });
    expect(within(dialog).getByText(/This trait now has observations/)).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: /Archive/ })).toBeChecked();
  });

  it("explains a refused archive in the dialog and a toast", async () => {
    loaded([weight]);
    api.updateTrait.mockRejectedValue(httpError(403, undefined));
    renderTraits();

    userEvent.click(await screen.findByRole("button", { name: "Archive or delete Fruit weight" }));
    userEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Archive trait" }));

    expect((await screen.findAllByText("You do not have permission to change traits in this project.")).length).toBeGreaterThan(0);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });
});
