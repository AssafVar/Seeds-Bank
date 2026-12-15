import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { trait } from "../../test-utils/pedigreeFixtures.js";
import { columnsStorageKey, readHiddenTraitIds, saveHiddenTraitIds, visibleTraits } from "../../libs/traits";
import PlantColumnsMenu from "./PlantColumnsMenu.jsx";

const traits = [trait(), trait({ id: 2, name: "Vigour", type: "scale" }), trait({ id: 3, name: "Fruit colour", type: "category" })];

describe("PlantColumnsMenu", () => {
  it("counts the shown trait columns and marks each one in the menu", () => {
    renderWithProviders(<PlantColumnsMenu traits={traits} hiddenIds={[2]} projectId="p1" onChange={jest.fn()} />);

    userEvent.click(screen.getByRole("button", { name: "Columns 3 of 4" }));

    const menu = screen.getByRole("menu", { name: "Trait columns" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Fruit weight" })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Vigour" })).toHaveAttribute("aria-checked", "false");
    expect(within(menu).getAllByRole("menuitemcheckbox")).toHaveLength(4);
  });

  it("hides and shows a column through onChange and stays open", () => {
    const onChange = jest.fn();
    const { rerender } = renderWithProviders(<PlantColumnsMenu traits={traits} hiddenIds={[]} projectId="p1" onChange={onChange} />);
    userEvent.click(screen.getByRole("button", { name: "Columns 4 of 4" }));

    userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Fruit weight" }));
    expect(onChange).toHaveBeenLastCalledWith([1]);

    rerender(<PlantColumnsMenu traits={traits} hiddenIds={[1, 3]} projectId="p1" onChange={onChange} />);
    userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Fruit weight" }));
    expect(onChange).toHaveBeenLastCalledWith([3]);
    expect(screen.getByRole("menu", { name: "Trait columns" })).toBeInTheDocument();
  });

  it("has a Photos column toggle, on by default, that hides through the same list", () => {
    const onChange = jest.fn();
    renderWithProviders(<PlantColumnsMenu traits={traits} hiddenIds={[]} projectId="p1" onChange={onChange} />);
    userEvent.click(screen.getByRole("button", { name: "Columns 4 of 4" }));

    const photosItem = screen.getByRole("menuitemcheckbox", { name: "Photos" });
    expect(photosItem).toHaveAttribute("aria-checked", "true");
    userEvent.click(photosItem);
    expect(onChange).toHaveBeenLastCalledWith([-1]);
  });

  it("counts the Photos column with the traits", () => {
    const { rerender } = renderWithProviders(<PlantColumnsMenu traits={traits} hiddenIds={[]} projectId="p1" onChange={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Columns 4 of 4" })).toBeInTheDocument();
    rerender(<PlantColumnsMenu traits={traits} hiddenIds={[-1]} projectId="p1" onChange={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Columns 3 of 4" })).toBeInTheDocument();
  });

  it("points to the Traits tab when the project has no traits", () => {
    renderWithProviders(<PlantColumnsMenu traits={[]} hiddenIds={[]} projectId="p1" onChange={jest.fn()} />);

    userEvent.click(screen.getByRole("button", { name: "Columns 1 of 1" }));

    expect(screen.getByRole("menuitem", { name: /No traits yet/ })).toHaveAttribute("href", "/app/projects/p1/traits");
  });
});

describe("saved trait columns", () => {
  afterEach(() => localStorage.clear());

  it("round-trips a choice per project", () => {
    saveHiddenTraitIds("p1", [2]);
    saveHiddenTraitIds("p2", [1, 3]);

    expect(JSON.parse(localStorage.getItem(columnsStorageKey("p1")))).toEqual([2]);
    expect(readHiddenTraitIds("p1")).toEqual([2]);
    expect(readHiddenTraitIds("p2")).toEqual([1, 3]);
    expect(readHiddenTraitIds("p3")).toEqual([]);
  });

  it.each([
    ["not JSON", "{oops"],
    ["not an array", '"fruit"'],
    ["an object", '{"a":1}'],
  ])("shows every column when the saved value is %s", (_, raw) => {
    localStorage.setItem(columnsStorageKey("p1"), raw);

    expect(readHiddenTraitIds("p1")).toEqual([]);
  });

  it("ignores non-numeric entries and ids of traits that no longer exist", () => {
    localStorage.setItem(columnsStorageKey("p1"), '["rank", 2, 99, null]');

    const hidden = readHiddenTraitIds("p1");
    expect(hidden).toEqual([2, 99]);
    expect(visibleTraits(traits, hidden).map((t) => t.id)).toEqual([1, 3]);
  });

  it("never lists an archived trait as a column", () => {
    expect(visibleTraits([trait({ archived: true }), trait({ id: 2 })], []).map((t) => t.id)).toEqual([2]);
  });
});
