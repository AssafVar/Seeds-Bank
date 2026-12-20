import React from "react";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import SyncChip from "./SyncChip";

describe("SyncChip", () => {
  it("is a real button with the full sentence as its name, and opens on click", () => {
    const onOpen = jest.fn();
    renderWithProviders(<SyncChip chip={{ kind: "sending", waiting: 3, attention: 0, done: 12, total: 40 }} onOpen={onOpen} />);
    const chip = screen.getByRole("button", { name: "Sending 12 of 40. Open details." });
    expect(chip.tagName).toBe("BUTTON");
    expect(chip).toHaveAttribute("type", "button");
    userEvent.click(chip);
    expect(onOpen).toHaveBeenCalled();
  });

  it("carries both the long and the short text (the narrow screen picks the short one)", () => {
    renderWithProviders(<SyncChip chip={{ kind: "offline", waiting: 3, attention: 1 }} onOpen={() => {}} />);
    const chip = screen.getByTestId("sync-chip");
    expect(within(chip).getByText("Offline, 4 waiting")).toHaveClass("chip-full");
    expect(within(chip).getByText("4")).toHaveClass("chip-short");
    expect(chip).toHaveAccessibleName("Offline, 4 waiting, 1 needs attention. Open details.");
  });

  it.each([
    [{ kind: "signin", waiting: 1, attention: 0 }, "Sign in to send"],
    [{ kind: "attention", waiting: 0, attention: 2 }, "2 need attention"],
    [{ kind: "waiting", waiting: 5, attention: 0 }, "5 waiting"],
    [{ kind: "sent", waiting: 0, attention: 0 }, "All sent"],
  ])("shows %o as the words, never colour alone", (chip, text) => {
    renderWithProviders(<SyncChip chip={chip} onOpen={() => {}} />);
    expect(within(screen.getByTestId("sync-chip")).getByText(text)).toHaveClass("chip-full");
  });
});
