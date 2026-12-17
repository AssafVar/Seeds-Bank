import React from "react";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "../../test-utils/renderWithProviders";
import { goOffline, goOnline, resetConnectivity } from "../../test-utils/connectivityControl";
import PhotoUploadChip from "../photos/PhotoUploadChip";
import OfflineChip from "./OfflineChip";
import StatusSlot from "./StatusSlot";

let mockAvailable = true;
jest.mock("../../hooks/useOfflineAvailable", () => ({
  __esModule: true,
  default: () => ({ available: mockAvailable, blocked: !mockAvailable, dismissWarning: () => {}, warningDismissed: false }),
}));

describe("OfflineChip", () => {
  it("is the word Offline with a hidden icon, not a button and not a live region", () => {
    renderWithProviders(<OfflineChip />);
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByTestId("CloudOffOutlinedIcon")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("StatusSlot", () => {
  beforeEach(() => {
    mockAvailable = true;
  });
  afterEach(resetConnectivity);

  it("shows the Offline chip with no signal and goes away when signal returns", () => {
    renderWithProviders(<StatusSlot />);
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
    goOffline();
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.getByTestId("status-slot")).toHaveStyle("min-height: 44px");
    goOnline();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
  });

  it("Offline wins over the photo upload chip while offline, and the upload chip returns online", () => {
    renderWithProviders(
      <StatusSlot>
        <PhotoUploadChip sending={2} failed={0} onJump={() => {}} />
      </StatusSlot>
    );
    expect(screen.getByLabelText("Sending 2")).toBeInTheDocument();
    goOffline();
    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(screen.queryByLabelText("Sending 2")).not.toBeInTheDocument();
    goOnline();
    expect(screen.getByLabelText("Sending 2")).toBeInTheDocument();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
  });

  it("never shows the chip when this phone cannot keep offline data", () => {
    mockAvailable = false;
    renderWithProviders(
      <StatusSlot>
        <PhotoUploadChip sending={1} failed={0} onJump={() => {}} />
      </StatusSlot>
    );
    goOffline();
    expect(screen.queryByText("Offline")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Sending 1")).toBeInTheDocument();
  });
});
