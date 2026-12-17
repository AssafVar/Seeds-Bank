import React from "react";
import { act, screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import OfflineUiProvider, { ANNOUNCE_DELAY_MS, useOfflineUi } from "./OfflineUiProvider";

function Probe() {
  const { notify } = useOfflineUi();
  return <button onClick={() => notify("Hello toast", "info", 4000)}>notify</button>;
}

const region = () => screen.getByTestId("connection-live-region");
const advance = (ms) => act(() => { jest.advanceTimersByTime(ms); });

describe("OfflineUiProvider live region", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    resetConnectivity();
    jest.useRealTimers();
  });

  it("is one polite status region and says nothing on first load", () => {
    renderWithProviders(<OfflineUiProvider><Probe /></OfflineUiProvider>);
    expect(region()).toHaveAttribute("role", "status");
    expect(region()).toHaveAttribute("aria-live", "polite");
    advance(ANNOUNCE_DELAY_MS * 2);
    expect(region()).toHaveTextContent("");
  });

  it("announces going offline after 3 seconds, and back online", () => {
    renderWithProviders(<OfflineUiProvider><Probe /></OfflineUiProvider>);
    goOffline();
    advance(ANNOUNCE_DELAY_MS - 100);
    expect(region()).toHaveTextContent("");
    advance(200);
    expect(region()).toHaveTextContent("You are offline.");
    expect(region()).not.toHaveTextContent("Scoring still works");
    goOnline();
    advance(ANNOUNCE_DELAY_MS + 100);
    expect(region()).toHaveTextContent("Back online.");
  });

  it("is silent for a drop shorter than 3 seconds", () => {
    renderWithProviders(<OfflineUiProvider><Probe /></OfflineUiProvider>);
    goOffline();
    advance(1500);
    goOnline();
    advance(ANNOUNCE_DELAY_MS * 2);
    expect(region()).toHaveTextContent("");
  });

  it("shows a Toast from notify", () => {
    renderWithProviders(<OfflineUiProvider><Probe /></OfflineUiProvider>);
    act(() => screen.getByText("notify").click());
    expect(screen.getByText("Hello toast")).toBeInTheDocument();
  });
});
