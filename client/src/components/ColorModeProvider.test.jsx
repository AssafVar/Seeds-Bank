import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setPrefersDark } from "../test-utils/mockMatchMedia";
import useColorMode from "../hooks/useColorMode";

function Probe() {
  const { mode, toggleMode } = useColorMode();
  return <button onClick={toggleMode}>mode:{mode}</button>;
}

const rootVar = (name) => document.documentElement.style.getPropertyValue(name);

describe("ColorModeProvider", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("follows the OS preference when nothing is stored, including live changes", () => {
    setPrefersDark(true);
    renderWithProviders(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("mode:dark");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");

    setPrefersDark(false);
    expect(screen.getByRole("button")).toHaveTextContent("mode:light");
  });

  it("prefers the stored mode over the OS preference", () => {
    localStorage.setItem("sb-color-mode", "light");
    setPrefersDark(true);
    renderWithProviders(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("mode:light");
  });

  it("toggling changes the CSS variables, data-theme and the stored value", () => {
    renderWithProviders(<Probe />);
    expect(rootVar("--color-primary")).toBe("#0F766E");
    expect(document.documentElement).toHaveAttribute("data-theme", "light");

    userEvent.click(screen.getByRole("button"));

    expect(rootVar("--color-primary")).toBe("#4CC9B0");
    expect(rootVar("--color-primary-rgb")).toBe("76, 201, 176");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(localStorage.getItem("sb-color-mode")).toBe("dark");
  });

  it("ignores and cleans up the retired palette key", () => {
    localStorage.setItem("sb-theme-id", "ocean");
    renderWithProviders(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("mode:light");
    expect(localStorage.getItem("sb-theme-id")).toBeNull();
  });

  it("falls back to the OS preference when the stored value is tampered with", () => {
    localStorage.setItem("sb-color-mode", "<script>");
    renderWithProviders(<Probe />);
    expect(screen.getByRole("button")).toHaveTextContent("mode:light");
  });
});
