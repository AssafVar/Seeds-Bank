import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia.js";
import { latestValue, plant, trait } from "../../test-utils/pedigreeFixtures.js";
import * as api from "../../services/serverCalls.js";
import PlantDetailDialog from "./PlantDetailDialog.jsx";

jest.mock("../../services/serverCalls.js", () =>
  require("../../test-utils/serverCallsMock").mockServerCalls(["getObservations", "createObservations", "updateObservation", "deleteObservation"])
);

jest.setTimeout(20000);

const weight = trait({ id: 1, name: "Fruit weight", unit: "g" });

const props = (over = {}) => ({
  plant: plant({ traits: [latestValue()] }),
  lineName: "Roma-A",
  populationName: "Spring 2026 · North field",
  userId: "u1",
  projectId: "p1",
  traits: [weight],
  traitsStatus: "ready",
  hasPrev: true,
  hasNext: true,
  onNavigate: jest.fn(),
  onClose: jest.fn(),
  onEditParents: jest.fn(),
  onDelete: jest.fn(),
  onRefresh: jest.fn(),
  ...over,
});

const sheet = () => screen.getByRole("dialog", { name: "RA-F3-001" });
const typeValue = async (text) => {
  userEvent.click(within(sheet()).getByRole("button", { name: /^Fruit weight/ }));
  userEvent.click(await within(sheet()).findByRole("button", { name: "Add observation" }));
  userEvent.type(await within(sheet()).findByLabelText("Value"), text);
};

describe("PlantDetailDialog (plant sheet)", () => {
  beforeEach(() => {
    api.getObservations.mockResolvedValue({ items: [], page: 1, pageSize: 10, totalCount: 0 });
  });
  afterEach(() => setViewport(1280));

  it("opens as a right-hand sheet on desktop, labelled by the tag", () => {
    setViewport(1280);
    renderWithProviders(<PlantDetailDialog {...props()} />);

    expect(sheet()).toHaveAttribute("aria-modal", "true");
    expect(sheet()).toHaveAttribute("data-anchor", "right");
    expect(within(sheet()).getByText("Roma-A")).toBeInTheDocument();
  });

  it("opens as a bottom sheet on a phone", () => {
    setViewport(390);
    renderWithProviders(<PlantDetailDialog {...props()} />);

    expect(sheet()).toHaveAttribute("data-anchor", "bottom");
  });

  it("no longer edits the four legacy fields, and shows the traits section instead", () => {
    renderWithProviders(<PlantDetailDialog {...props()} />);

    expect(within(sheet()).queryByLabelText("Fruit color")).not.toBeInTheDocument();
    expect(within(sheet()).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(within(sheet()).getByRole("heading", { name: "Traits" })).toBeInTheDocument();
    expect(within(sheet()).getByRole("button", { name: /^Fruit weight/ })).toHaveTextContent("88 g");
  });

  it("closes straight away when nothing was entered", () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);

    userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));

    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before discarding an entered value, and Keep editing keeps it", async () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);
    await typeValue("55");

    userEvent.keyboard("{Escape}");
    const confirm = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(p.onClose).not.toHaveBeenCalled();
    userEvent.click(within(confirm).getByRole("button", { name: "Keep editing" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Discard changes?" })).not.toBeInTheDocument());
    expect(within(sheet()).getByLabelText("Value")).toHaveValue("55");
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("closes after Discard", async () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);
    await typeValue("55");

    userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));
    userEvent.click(await screen.findByRole("button", { name: "Discard" }));

    await waitFor(() => expect(p.onClose).toHaveBeenCalledTimes(1));
  });

  it("moves to the previous and next plant with the arrows", () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);

    userEvent.click(within(sheet()).getByRole("button", { name: "Next plant" }));
    userEvent.click(within(sheet()).getByRole("button", { name: "Previous plant" }));

    expect(p.onNavigate).toHaveBeenNthCalledWith(1, 1);
    expect(p.onNavigate).toHaveBeenNthCalledWith(2, -1);
  });

  it("disables an arrow when there is no plant that way", () => {
    renderWithProviders(<PlantDetailDialog {...props({ hasPrev: false, hasNext: false })} />);

    expect(within(sheet()).getByRole("button", { name: "Next plant" })).toBeDisabled();
    expect(within(sheet()).getByRole("button", { name: "Previous plant" })).toBeDisabled();
  });

  it("hands Delete plant and Edit parents to the page", () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);

    userEvent.click(within(sheet()).getByRole("button", { name: "Edit parents" }));
    userEvent.click(within(sheet()).getByRole("button", { name: "Delete plant" }));

    expect(p.onEditParents).toHaveBeenCalledWith(p.plant);
    expect(p.onDelete).toHaveBeenCalledWith(p.plant);
  });
});
