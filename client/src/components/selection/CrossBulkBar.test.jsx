import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import CrossBulkBar from "./CrossBulkBar.jsx";

describe("CrossBulkBar", () => {
  it("shows the count and the father, and records", () => {
    const onRecord = jest.fn();
    const onClear = jest.fn();
    renderWithProviders(<CrossBulkBar count={12} fatherTag="RA-F3-017" isMobile={false} onClear={onClear} onRecord={onRecord} />);
    expect(screen.getByText("12 ticked")).toBeInTheDocument();
    expect(screen.getByText("× RA-F3-017")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Record crosses" }));
    userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("blocks recording until a father is chosen", () => {
    renderWithProviders(<CrossBulkBar count={2} fatherTag={undefined} isMobile onClear={jest.fn()} onRecord={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Record crosses" })).toBeDisabled();
    expect(screen.getByText("Choose a father to continue.")).toBeInTheDocument();
  });

  it("disables the button above 1000 and says how many to untick", () => {
    renderWithProviders(<CrossBulkBar count={1003} fatherTag="A" isMobile onClear={jest.fn()} onRecord={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Record crosses" })).toBeDisabled();
    expect(screen.getByText("You can cross up to 1000 mothers at a time. Untick 3.")).toBeInTheDocument();
  });
});
