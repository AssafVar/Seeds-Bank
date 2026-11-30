import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setPrefersDark } from "../../test-utils/mockMatchMedia";
import AccountAppearance from "./AccountAppearance.jsx";

describe("AccountAppearance", () => {
  beforeEach(() => localStorage.clear());

  it("has Light, Dark and System, with System selected when nothing is stored", () => {
    renderWithProviders(<AccountAppearance />);

    expect(screen.getByRole("radiogroup", { name: "Colour mode" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Light" })).not.toBeChecked();
  });

  it("selects Dark and stores it", () => {
    renderWithProviders(<AccountAppearance />);

    userEvent.click(screen.getByRole("radio", { name: "Dark" }));

    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(localStorage.getItem("sb-color-mode")).toBe("dark");
  });

  it("choosing System removes the stored value and follows the device", () => {
    localStorage.setItem("sb-color-mode", "light");
    setPrefersDark(true);
    renderWithProviders(<AccountAppearance />);
    expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();

    userEvent.click(screen.getByRole("radio", { name: "System" }));

    expect(localStorage.getItem("sb-color-mode")).toBeNull();
    expect(screen.getByRole("radio", { name: "System" })).toBeChecked();
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
  });
});
