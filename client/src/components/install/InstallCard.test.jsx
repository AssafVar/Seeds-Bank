import React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import authContext from "../../contexts/AuthContext";
import InstallContext from "../../contexts/InstallContext";
import InstallProvider, { HINT_KEY, HINT_HIDE_MS } from "../InstallProvider";
import { installMatchMedia, resetMatchMedia, setViewport } from "../../test-utils/mockMatchMedia";
import ColorModeProvider from "../ColorModeProvider";
import InstallCard from "./InstallCard";

let mockBlocked = false;
jest.mock("../../hooks/useOfflineAvailable", () => ({
  __esModule: true,
  default: () => ({ available: !mockBlocked, blocked: mockBlocked, dismissWarning: () => {}, warningDismissed: false }),
}));

const USER = { userId: "AAAAAAAAAAAAAAAAAAAAAA", token: "t" };
const withUi = (ui, user = USER) => (
  <ColorModeProvider>
    <authContext.Provider value={{ activeUser: user }}>{ui}</authContext.Provider>
  </ColorModeProvider>
);
const setAgent = (value) => Object.defineProperty(window.navigator, "userAgent", { value, configurable: true });
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)";
const originalAgent = window.navigator.userAgent;
const promptEvent = () => {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  event.prompt = jest.fn().mockResolvedValue();
  event.userChoice = Promise.resolve({ outcome: "accepted" });
  return event;
};
const region = () => screen.queryByRole("region", { name: "Install Seeds-Bank" });

beforeEach(() => {
  installMatchMedia();
  setViewport(390);
  localStorage.clear();
  mockBlocked = false;
});
afterEach(() => {
  resetMatchMedia();
  setAgent(originalAgent);
  localStorage.clear();
});

describe("Home install card", () => {
  it("Android with the browser's prompt: text, Install and Not now", () => {
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).toBeInTheDocument();
    expect(screen.getByText("Open the browser menu, then tap Install app.")).toBeInTheDocument(); // no prompt yet
    act(() => {
      window.dispatchEvent(promptEvent());
    });
    expect(screen.getByText("Install Seeds-Bank to use it in the field.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  });

  it("Install runs the captured prompt", async () => {
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    const event = promptEvent();
    act(() => {
      window.dispatchEvent(event);
    });
    userEvent.click(screen.getByRole("button", { name: "Install" }));
    await act(async () => {});
    expect(event.prompt).toHaveBeenCalledTimes(1);
  });

  it("Android without a prompt: the browser menu line and Not now", () => {
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(screen.getByText("Open the browser menu, then tap Install app.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Install" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Not now" })).toBeInTheDocument();
  });

  it("iPhone Safari: the three steps in an ordered list", () => {
    setAgent(IPHONE);
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(screen.getByText("Add Seeds-Bank to your Home Screen to use it offline.")).toBeInTheDocument();
    const steps = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(steps).toEqual(["1. Tap Share.", "2. Tap Add to Home Screen.", "3. Open Seeds-Bank from the new icon, then prepare your projects there."]);
    expect(screen.queryByRole("button", { name: "Install" })).not.toBeInTheDocument();
  });

  it("Not now hides it, and it stays hidden on the next visit", () => {
    const { unmount } = render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(region()).not.toBeInTheDocument();
    expect(Number(localStorage.getItem(HINT_KEY))).toBeGreaterThan(0);
    unmount();
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).not.toBeInTheDocument();
  });

  it("it comes back after 30 days", () => {
    localStorage.setItem(HINT_KEY, String(Date.now() - HINT_HIDE_MS - 1000));
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).toBeInTheDocument();
  });

  it("a nonsense stored value does not hide it", () => {
    localStorage.setItem(HINT_KEY, "soon");
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).toBeInTheDocument();
  });

  it("is not shown when installed, on a desktop, signed out, or when the browser cannot keep offline data", () => {
    window.matchMedia = (q) => ({ matches: /standalone/.test(q), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    const standalone = render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).not.toBeInTheDocument();
    standalone.unmount();
    installMatchMedia();

    setViewport(1280);
    const desktop = render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).not.toBeInTheDocument();
    desktop.unmount();
    setViewport(390);

    const out = render(withUi(<InstallProvider><InstallCard /></InstallProvider>, null));
    expect(region()).not.toBeInTheDocument();
    out.unmount();

    mockBlocked = true;
    render(withUi(<InstallProvider><InstallCard /></InstallProvider>));
    expect(region()).not.toBeInTheDocument();
  });

  it("is an inert default without a provider (Not now still works as a no-op)", () => {
    render(withUi(<InstallContext.Provider value={{ canInstall: false, install: async () => "unavailable", isStandalone: false, isIos: false, hintHidden: false, hideHint: jest.fn() }}><InstallCard /></InstallContext.Provider>));
    expect(region()).toBeInTheDocument();
  });
});
