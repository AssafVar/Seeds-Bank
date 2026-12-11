import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import SeedLotCard from "./SeedLotCard.jsx";

const row = (over = {}) => ({
  pollinationId: 1, lotId: null, status: "notHarvested", isSelf: false, pollinatedOn: "2026-12-03", harvestedOn: null,
  mother: { plantId: "a", tag: "RA-S2-009" }, father: { plantId: "b", tag: "SC-F1-006" },
  becomes: { lineName: "Roma", startsNewLine: false, kind: "F", generation: 4, label: "F4" },
  ...over,
});
const actions = { onEdit: jest.fn(), onAdd: jest.fn(), onSow: jest.fn() };

describe("SeedLotCard parents", () => {
  it("marks a cross and shows what it becomes", () => {
    renderWithProviders(<ul><SeedLotCard row={row()} actions={actions} /></ul>);
    expect(screen.getByRole("heading", { name: /RA-S2-009 × SC-F1-006 · cross/ })).toBeInTheDocument();
    expect(screen.getByText("Becomes F4")).toBeInTheDocument();
  });

  it("marks a self and leaves a removed parent without a becomes line", () => {
    renderWithProviders(<ul><SeedLotCard row={row({ isSelf: true, father: null, becomes: null })} actions={actions} /></ul>);
    expect(screen.getByRole("heading", { name: /RA-S2-009 · selfed/ })).toBeInTheDocument();
    expect(screen.getByText("Becomes no line: a parent was removed")).toBeInTheDocument();
  });
});
