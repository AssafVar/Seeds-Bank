import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setViewport } from "../../test-utils/mockMatchMedia.js";
import { plant } from "../../test-utils/pedigreeFixtures.js";
import PlantDetailDialog from "./PlantDetailDialog.jsx";

jest.mock("../../services/serverCalls.js", () => require("../../test-utils/serverCallsMock").mockServerCalls([]));

const props = (over = {}) => ({
  plant: plant(),
  lineName: "Roma-A",
  populationName: "Spring 2026 · North field",
  onClose: jest.fn(),
  onSaveTraits: jest.fn().mockResolvedValue(undefined),
  onEditParents: jest.fn(),
  onDelete: jest.fn(),
  ...over,
});

const sheet = () => screen.getByRole("dialog", { name: "RA-F3-001" });

describe("PlantDetailDialog (plant sheet)", () => {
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

  it("closes straight away when nothing was edited", () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);

    userEvent.click(within(sheet()).getByRole("button", { name: "Close" }));

    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before discarding a dirty edit, and Keep editing keeps the value", async () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);
    const field = within(sheet()).getByLabelText("Fruit color");
    userEvent.clear(field);
    userEvent.type(field, "Yellow");

    userEvent.keyboard("{Escape}");
    const confirm = await screen.findByRole("dialog", { name: "Discard changes?" });
    expect(p.onClose).not.toHaveBeenCalled();
    userEvent.click(within(confirm).getByRole("button", { name: "Keep editing" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Discard changes?" })).not.toBeInTheDocument());
    expect(within(sheet()).getByLabelText("Fruit color")).toHaveValue("Yellow");
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("saves all four traits with the version, then closes", async () => {
    const p = props();
    renderWithProviders(<PlantDetailDialog {...p} />);
    const field = within(sheet()).getByLabelText("Seed color");
    userEvent.clear(field);
    userEvent.type(field, "Black");

    userEvent.click(within(sheet()).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(p.onClose).toHaveBeenCalledTimes(1));
    expect(p.onSaveTraits).toHaveBeenCalledWith(p.plant, { fruitColor: "Red", fruitWeight: "88", seedColor: "Black", seedWeight: "3.1", version: 1 });
  });

  it("keeps the sheet open with the message when saving fails", async () => {
    const p = props({ onSaveTraits: jest.fn().mockRejectedValue(new Error("boom")) });
    renderWithProviders(<PlantDetailDialog {...p} />);
    userEvent.type(within(sheet()).getByLabelText("Seed color"), "x");

    userEvent.click(within(sheet()).getByRole("button", { name: "Save" }));

    expect(await within(sheet()).findByRole("alert")).toHaveTextContent("Could not save the plant. Nothing was changed.");
    expect(p.onClose).not.toHaveBeenCalled();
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
