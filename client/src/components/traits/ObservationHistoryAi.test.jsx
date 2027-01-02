import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { observation, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import ObservationHistory from "./ObservationHistory.jsx";

jest.mock("../../services/serverCalls.js", () => require("../../test-utils/serverCallsMock").mockServerCalls(["getObservations"]));

const colour = trait({ id: 3, name: "Fruit colour", type: "category", unit: null, options: [{ id: 21, label: "Red", position: 1 }, { id: 22, label: "Pink", position: 2 }] });

afterEach(() => jest.resetAllMocks());

const show = () =>
  renderWithProviders(<ObservationHistory userId="u1" projectId="p1" plantId="pl-1" trait={colour} version={0} onEdit={jest.fn()} onDelete={jest.fn()} onGone={jest.fn()} />);

describe("ObservationHistory and AI values", () => {
  it("shows a waiting AI value with the dashed tag and no Edit or Delete, and an accepted one as accepted by you", async () => {
    api.getObservations.mockResolvedValue({
      items: [
        observation({ id: 2, traitId: 3, value: null, optionId: 21, optionLabel: "Red", source: "ai_suggested", confirmed: false, observedOn: "2026-09-02" }),
        observation({ id: 1, traitId: 3, value: null, optionId: 22, optionLabel: "Pink", source: "ai_suggested", confirmed: true, observedOn: "2026-09-01" }),
        observation({ id: 3, traitId: 3, value: null, optionId: 22, optionLabel: "Pink", source: "typed", confirmed: true, observedOn: "2026-08-30" }),
      ],
      page: 1,
      pageSize: 10,
      totalCount: 3,
    });
    const { container } = show();
    expect(await screen.findByText("AI, not confirmed")).toBeInTheDocument();
    expect(screen.getByText("AI, accepted by you")).toBeInTheDocument();
    expect(screen.getByText("AI, accepted by you").closest(".MuiChip-root")).toHaveStyle({ borderStyle: "solid" });
    expect(screen.getByText("AI, not confirmed").closest(".MuiChip-root")).toHaveStyle({ borderStyle: "dashed" });
    expect(screen.getByText("Typed")).toBeInTheDocument();
    expect(screen.queryByText("Unconfirmed")).not.toBeInTheDocument();
    await waitFor(() => expect(container.querySelectorAll("[aria-label^='Edit ']").length).toBe(2));
    const wrap = within(container);
    expect(wrap.getAllByRole("button", { name: /^Delete Fruit colour/ })).toHaveLength(2);
  });
});
