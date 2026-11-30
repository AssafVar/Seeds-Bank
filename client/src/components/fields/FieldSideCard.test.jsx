import React from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { containerField, subA, subB } from "../../test-utils/fieldFixtures";
import FieldSideCard from "./FieldSideCard.jsx";

const TODAY = new Date(2026, 5, 14);
const setup = (props = {}) => {
  const handlers = { onSelectSub: jest.fn(), onOpenTab: jest.fn() };
  renderWithProviders(
    <FieldSideCard field={containerField} subFields={[subA, subB]} selectedSubId={null} totalHours={5.5} totalCost={110} today={TODAY} {...handlers} {...props} />
  );
  return handlers;
};

describe("FieldSideCard", () => {
  it("shows the outline, the totals and the next event", () => {
    setup();
    expect(screen.getByRole("img", { name: "Outline of North-2 with 2 sub-fields" })).toBeInTheDocument();
    expect(screen.getByText("5.5h")).toBeInTheDocument();
    expect(screen.getByText("$110.00")).toBeInTheDocument();
    expect(screen.getByText("Harvest in 36 days")).toBeInTheDocument();
  });

  it("lists sub-fields with status and variety, and selects one", () => {
    const { onSelectSub } = setup();
    const list = screen.getByRole("list", { name: "Sub-fields" });
    expect(within(list).getByText("Cherry · 20 plants")).toBeInTheDocument();
    expect(within(list).getByText("Custom · 10 plants")).toBeInTheDocument();
    userEvent.click(within(list).getByText("B"));
    expect(onSelectSub).toHaveBeenCalledWith(92);
  });

  it("says No boundary drawn instead of an empty box", () => {
    setup({ field: { ...containerField, vertices: [{ x: 0, y: 0 }] }, subFields: [] });
    expect(screen.getByText("No boundary drawn")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });

  it("opens the map tab, and calls the action Edit layout for a canvas field", () => {
    const first = setup();
    userEvent.click(screen.getByRole("button", { name: "Edit map" }));
    expect(first.onOpenTab).toHaveBeenCalledWith("map");
  });

  it("says Edit layout and Nothing dated for an undrawn canvas field", () => {
    setup({ field: { ...containerField, geoVertices: null, vertices: [] }, subFields: [] });
    expect(screen.getByRole("button", { name: "Edit layout" })).toBeInTheDocument();
    expect(screen.getByText("Nothing dated")).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Sub-fields" })).not.toBeInTheDocument();
  });
});
