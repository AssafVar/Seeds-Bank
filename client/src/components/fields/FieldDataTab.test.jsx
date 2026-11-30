import React from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { getVegetableVarieties, updateFieldProperties } from "../../services/serverCalls.js";
import { containerField, subA, subB } from "../../test-utils/fieldFixtures";
import FieldDataTab from "./FieldDataTab.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getVegetableVarieties", "updateFieldProperties"])
);

const TODAY = new Date(2026, 5, 14);
const setup = (props = {}) => {
  const h = { onSelectSub: jest.fn(), onOpenTab: jest.fn(), replaceField: jest.fn() };
  renderWithProviders(
    <FieldDataTab userId="u1" projectId="5" field={containerField} subFields={[subA, subB]} selectedSubId={null} today={TODAY} {...h} {...props} />
  );
  return h;
};

beforeEach(() => {
  jest.resetAllMocks();
  getVegetableVarieties.mockResolvedValue([{ name: "Cherry", plantSpacing: 0.3, rowSpacing: 0.5 }]);
});

describe("FieldDataTab", () => {
  it("shows a season row per sub-field and the first sub-field's form", async () => {
    setup();
    expect(screen.getByRole("list", { name: "Season board" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "A, growing, sown 10 Mar, harvest 20 Jul" })).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Season data for A" });
    expect(within(form).getByLabelText("Sowing date")).toHaveValue("2026-03-10");
  });

  it("switches the form to the sub-field picked with the chips", () => {
    const { onSelectSub } = setup();
    userEvent.click(screen.getByRole("button", { name: "B" }));
    expect(onSelectSub).toHaveBeenCalledWith(92);
  });

  it("follows the selected sub-field from the URL", () => {
    setup({ selectedSubId: 92 });
    expect(screen.getByRole("form", { name: "Season data for B" })).toBeInTheDocument();
  });

  it("saves the form through updateFieldProperties, keeping name and spacing, and patches the page", async () => {
    updateFieldProperties.mockResolvedValue({ ...subA, notes: "Pruned" });
    const h = setup();
    userEvent.type(screen.getByLabelText("Notes"), "Pruned");
    userEvent.click(screen.getByRole("button", { name: "Save season data" }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(updateFieldProperties).toHaveBeenCalledWith("u1", "5", 91, expect.objectContaining({
      name: "A", plantSpacing: 0.3, status: "growing", variety: "Cherry",
      sowingDate: "2026-03-10", harvestDate: "2026-07-20", notes: "Pruned", yieldAmount: null,
    }));
    expect(h.replaceField).toHaveBeenCalledWith(expect.objectContaining({ notes: "Pruned" }));
  });

  it("disables the other sub-field chips while the form has unsaved edits", () => {
    setup();
    const other = screen.getByRole("button", { name: "B" });
    expect(other).not.toHaveAttribute("aria-disabled", "true");
    userEvent.type(screen.getByLabelText("Notes"), "x");
    expect(other).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByText("Save your changes to switch to another sub-field.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "A" })).not.toHaveAttribute("aria-disabled", "true");
    userEvent.type(screen.getByLabelText("Notes"), "{backspace}");
    expect(other).not.toHaveAttribute("aria-disabled", "true");
  });

  it("enables the chips again after a save", async () => {
    updateFieldProperties.mockResolvedValue({ ...subA, notes: "x" });
    setup();
    userEvent.type(screen.getByLabelText("Notes"), "x");
    userEvent.click(screen.getByRole("button", { name: "Save season data" }));
    await screen.findByText("Saved.");
    await waitFor(() => expect(screen.getByRole("button", { name: "B" })).not.toHaveAttribute("aria-disabled", "true"));
  });

  it("refuses a harvest date before sowing without calling the server", async () => {
    setup();
    const harvest = screen.getByLabelText("Harvest date");
    userEvent.clear(harvest);
    userEvent.type(harvest, "2026-01-01");
    userEvent.click(screen.getByRole("button", { name: "Save season data" }));
    expect(await screen.findByText("Harvest cannot be before sowing.")).toBeInTheDocument();
    expect(updateFieldProperties).not.toHaveBeenCalled();
  });

  it("shows an error when saving fails", async () => {
    updateFieldProperties.mockResolvedValue(undefined);
    const h = setup();
    userEvent.click(screen.getByRole("button", { name: "Save season data" }));
    expect(await screen.findByText(/Could not save/)).toBeInTheDocument();
    expect(h.replaceField).not.toHaveBeenCalled();
  });

  it("limits unit and notes like the server", () => {
    setup();
    expect(screen.getByLabelText("Unit")).toHaveAttribute("maxlength", "30");
    expect(screen.getByLabelText("Notes")).toHaveAttribute("maxlength", "2000");
  });

  it("shows an empty state that opens the map when there are no sub-fields", () => {
    const h = setup({ subFields: [] });
    expect(screen.getByText("No sub-fields yet")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Open the map" }));
    expect(h.onOpenTab).toHaveBeenCalledWith("map");
  });

  it("shows a standalone planted field's own data", () => {
    setup({ field: { ...subA, parentFieldId: null }, subFields: [] });
    expect(screen.getByRole("form", { name: "Season data for A" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Sub-field" })).not.toBeInTheDocument();
  });
});
