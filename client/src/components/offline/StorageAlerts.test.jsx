import React from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import FreeSpaceDialog from "./FreeSpaceDialog";
import StorageBlockedAlert from "./StorageBlockedAlert";
import StorageFullAlert from "./StorageFullAlert";

describe("StorageFullAlert", () => {
  it("says the value was not saved and the waiting items are safe, takes focus, and retries", () => {
    const onRetry = jest.fn();
    renderWithProviders(<StorageFullAlert waiting={12} onRetry={onRetry} />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveFocus();
    expect(alert).toHaveTextContent("This phone is full, so this value was not saved.");
    expect(alert).toHaveTextContent("Your 12 waiting items are safe. Free up space, then tap Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("uses the empty-queue line and the singular", () => {
    const { rerender } = renderWithProviders(<StorageFullAlert waiting={0} onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing is waiting yet. Free up space, then tap Try again.");
    rerender(<StorageFullAlert waiting={1} onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Your 1 waiting item is safe.");
  });

  it("has a wording for preparing a project", () => {
    renderWithProviders(<StorageFullAlert variant="prepare" onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Not enough space on this phone to use this project offline.");
  });

  it("opens the Free up space dialog, which closes with Close and with Escape", async () => {
    renderWithProviders(<StorageFullAlert waiting={2} onRetry={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "How to free space" }));
    const dialog = screen.getByRole("dialog", { name: "Free up space" });
    expect(dialog).toHaveTextContent("Delete photos and videos you no longer need.");
    expect(dialog).toHaveTextContent("Remove apps you do not use.");
    expect(dialog).toHaveTextContent("Then come back here and tap Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "How to free space" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("FreeSpaceDialog", () => {
  it("renders nothing when closed", () => {
    renderWithProviders(<FreeSpaceDialog open={false} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

let mockAvail;
jest.mock("../../hooks/useOfflineAvailable", () => ({ __esModule: true, default: () => mockAvail }));

describe("StorageBlockedAlert", () => {
  const base = { available: false, blocked: true, warningDismissed: false, dismissWarning: jest.fn() };
  it("warns once with both lines, and Got it dismisses", () => {
    mockAvail = { ...base };
    renderWithProviders(<StorageBlockedAlert />);
    expect(screen.getByText("This browser can't keep data for offline use.")).toBeInTheDocument();
    expect(screen.getByText(/Scoring still works with signal\. To use it offline, open Seeds-Bank in a normal \(not private\) window\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(base.dismissWarning).toHaveBeenCalled();
  });

  it("shows nothing when dismissed, when storage works, or when not checked", () => {
    for (const state of [{ warningDismissed: true }, { blocked: false, available: true }, { blocked: false }]) {
      mockAvail = { ...base, ...state };
      const { container, unmount } = renderWithProviders(<StorageBlockedAlert />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
