import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../test-utils/renderWithProviders.jsx";
import { setPrefersDark } from "../test-utils/mockMatchMedia";
import useColorMode from "../hooks/useColorMode";

function Probe() {
  const { mode, toggleMode } = useColorMode();
  return <button onClick={toggleMode}>mode:{mode}</button>;
}

function PrefProbe() {
  const { mode, preference, setMode } = useColorMode();
  return (
    <>
      <p>pref:{preference} mode:{mode}</p>
      {["light", "dark", "system", "banana"].map((v) => (
        <button key={v} onClick={() => setMode(v)}>set {v}</button>
      ))}
    </>
  );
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

  it("reports system as the preference when nothing is stored", () => {
    renderWithProviders(<PrefProbe />);
    expect(screen.getByText(/pref:system/)).toBeInTheDocument();
  });

  it("choosing System clears the stored value and follows the OS live", () => {
    localStorage.setItem("sb-color-mode", "dark");
    renderWithProviders(<PrefProbe />);
    expect(screen.getByText("pref:dark mode:dark")).toBeInTheDocument();

    userEvent.click(screen.getByRole("button", { name: "set system" }));

    expect(localStorage.getItem("sb-color-mode")).toBeNull();
    expect(screen.getByText("pref:system mode:light")).toBeInTheDocument();
    setPrefersDark(true);
    expect(screen.getByText("pref:system mode:dark")).toBeInTheDocument();
  });

  it("stores an explicit light or dark choice and ignores unknown values", () => {
    renderWithProviders(<PrefProbe />);
    userEvent.click(screen.getByRole("button", { name: "set dark" }));
    expect(localStorage.getItem("sb-color-mode")).toBe("dark");
    userEvent.click(screen.getByRole("button", { name: "set banana" }));
    expect(screen.getByText("pref:dark mode:dark")).toBeInTheDocument();
    expect(localStorage.getItem("sb-color-mode")).toBe("dark");
  });
});

describe("ColorModeProvider theme-color tags", () => {
  afterEach(() => {
    localStorage.clear();
    document.head.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.remove());
  });

  it("sets the browser bar colour for the chosen mode", () => {
    const tag = document.createElement("meta");
    tag.setAttribute("name", "theme-color");
    tag.setAttribute("content", "x");
    document.head.appendChild(tag);
    localStorage.setItem("sb-color-mode", "dark");
    renderWithProviders(<div />);
    const dark = tag.getAttribute("content");
    expect(dark).toMatch(/^#/);
    cleanup();
    localStorage.setItem("sb-color-mode", "light");
    renderWithProviders(<div />);
    expect(tag.getAttribute("content")).not.toBe(dark);
  });
});
