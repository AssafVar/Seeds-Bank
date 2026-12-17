import React from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { resetConnectivity } from "../../test-utils/connectivityControl";
import { connectivity } from "../../libs/connectivity";
import NeedsSignalPage, { STILL_NO_SIGNAL } from "./NeedsSignalPage";
import OfflineUiProvider from "./OfflineUiProvider";

const renderPage = (props) => renderWithProviders(<OfflineUiProvider><NeedsSignalPage {...props} /></OfflineUiProvider>);

describe("NeedsSignalPage", () => {
  let onLine;
  beforeEach(() => {
    onLine = jest.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
  });
  afterEach(() => {
    onLine.mockRestore();
    jest.restoreAllMocks();
    resetConnectivity();
  });

  it("shows the heading, the generic body and Try again, and focuses the heading", () => {
    renderPage();
    const heading = screen.getByRole("heading", { name: "Needs signal" });
    expect(heading).toHaveFocus();
    expect(screen.getByText("This page loads over the internet. It will load by itself when signal is back.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(document.title).toBe("Needs signal | Seeds-Bank");
  });

  it("the heading is at least body size", () => {
    renderPage();
    expect(screen.getByRole("heading", { name: "Needs signal" })).toHaveStyle("font-size: 1.25rem");
    expect(screen.queryByRole("link", { name: "Back to Projects" })).not.toBeInTheDocument();
  });

  it.each([
    ["admin", "Admin needs signal. It will load by itself when signal is back."],
    ["news", "News needs signal."],
    ["climate", "Climate data needs signal."],
  ])("uses the %s words", (kind, text) => {
    renderPage({ kind });
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("says the server can't be reached when the browser thinks it is online", () => {
    onLine.mockReturnValue(true);
    renderPage();
    expect(screen.getByText("Seeds-Bank can't be reached right now. Check your signal and try again.")).toBeInTheDocument();
  });

  it("shows Not ready for offline for a project, with a Go to Home link", () => {
    renderPage({ kind: "project" });
    expect(screen.getByRole("heading", { name: "Not ready for offline" })).toHaveFocus();
    expect(screen.getByText("Open this project once with signal to use it offline.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", "/app");
    expect(screen.getByRole("link", { name: "Back to Projects" })).toHaveAttribute("href", "/app/projects");
    expect(document.title).toBe("Not ready for offline | Seeds-Bank");
  });

  it("Try again that finds no signal returns focus to the heading and announces it", async () => {
    jest.spyOn(connectivity, "recheck").mockResolvedValue("offline");
    renderPage();
    const button = screen.getByRole("button", { name: "Try again" });
    act(() => button.focus());
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("connection-live-region")).toHaveTextContent(STILL_NO_SIGNAL));
    expect(connectivity.recheck).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "Needs signal" })).toHaveFocus();
    expect(screen.getByTestId("connection-live-region")).toHaveTextContent(STILL_NO_SIGNAL);
  });

  it("Try again that finds signal announces nothing", async () => {
    jest.spyOn(connectivity, "recheck").mockResolvedValue("online");
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(connectivity.recheck).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Try again" })).not.toHaveAttribute("aria-busy"));
    expect(screen.getByTestId("connection-live-region")).toHaveTextContent("");
  });
});
