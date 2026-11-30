import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { ALL_TRAIT_KEYS, COLUMNS_STORAGE_KEY, readTraitKeys, saveTraitKeys } from "../../libs/plantColumns";
import PlantColumnsMenu from "./PlantColumnsMenu.jsx";

describe("PlantColumnsMenu", () => {
  it("counts the shown trait columns and marks each one in the menu", () => {
    renderWithProviders(<PlantColumnsMenu traitKeys={["fruitColor", "seedWeight"]} onChange={jest.fn()} />);

    userEvent.click(screen.getByRole("button", { name: "Columns 2 of 4" }));

    const menu = screen.getByRole("menu", { name: "Trait columns" });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Fruit color" })).toHaveAttribute("aria-checked", "true");
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Fruit wt (g)" })).toHaveAttribute("aria-checked", "false");
    expect(within(menu).getAllByRole("menuitemcheckbox")).toHaveLength(4);
  });

  it("hides a column, keeps the display order when showing one again, and stays open", () => {
    const onChange = jest.fn();
    const { rerender } = renderWithProviders(<PlantColumnsMenu traitKeys={ALL_TRAIT_KEYS} onChange={onChange} />);
    userEvent.click(screen.getByRole("button", { name: "Columns 4 of 4" }));

    userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Fruit color" }));
    expect(onChange).toHaveBeenLastCalledWith(["fruitWeight", "seedColor", "seedWeight"]);

    rerender(<PlantColumnsMenu traitKeys={["seedColor"]} onChange={onChange} />);
    userEvent.click(screen.getByRole("menuitemcheckbox", { name: "Fruit color" }));
    expect(onChange).toHaveBeenLastCalledWith(["fruitColor", "seedColor"]);
    expect(screen.getByRole("menu", { name: "Trait columns" })).toBeInTheDocument();
  });
});

describe("saved trait columns", () => {
  afterEach(() => localStorage.clear());

  it("round-trips a choice through localStorage", () => {
    saveTraitKeys(["seedColor"]);

    expect(JSON.parse(localStorage.getItem(COLUMNS_STORAGE_KEY))).toEqual(["seedColor"]);
    expect(readTraitKeys()).toEqual(["seedColor"]);
  });

  it("keeps an empty choice: every trait column hidden", () => {
    saveTraitKeys([]);

    expect(readTraitKeys()).toEqual([]);
  });

  it.each([
    ["nothing saved", null],
    ["not JSON", "{oops"],
    ["not an array", '"fruitColor"'],
    ["an unknown key", '["fruitColor","rank"]'],
    ["a non-string", "[1]"],
  ])("falls back to all four when the saved value is %s", (_, raw) => {
    if (raw !== null) localStorage.setItem(COLUMNS_STORAGE_KEY, raw);

    expect(readTraitKeys()).toEqual(ALL_TRAIT_KEYS);
  });
});
