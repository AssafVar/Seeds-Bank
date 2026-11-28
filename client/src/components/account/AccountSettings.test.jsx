import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import { setPrefersDark } from "../../test-utils/mockMatchMedia";
import AccountSettings from "./AccountSettings.jsx";

describe("AccountSettings", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("offers light and dark with the OS preference selected when nothing is stored", () => {
    setPrefersDark(true);
    renderWithProviders(<AccountSettings />);

    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Light" })).not.toBeChecked();
  });

  it("selects a mode and persists it to localStorage", () => {
    renderWithProviders(<AccountSettings />);

    expect(screen.getByRole("radio", { name: "Light" })).toBeChecked();
    userEvent.click(screen.getByRole("radio", { name: "Dark" }));

    expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(localStorage.getItem("sb-color-mode")).toBe("dark");
  });
});
