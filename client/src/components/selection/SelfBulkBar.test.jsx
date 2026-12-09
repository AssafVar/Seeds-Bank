import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "../../test-utils/renderWithProviders.jsx";
import SelfBulkBar from "./SelfBulkBar.jsx";

describe("SelfBulkBar", () => {
  it("shows the count and acts", () => {
    const onMark = jest.fn();
    const onClear = jest.fn();
    renderWithProviders(<SelfBulkBar count={12} isMobile={false} onClear={onClear} onMark={onMark} />);
    expect(screen.getByText("12 ticked")).toBeInTheDocument();
    userEvent.click(screen.getByRole("button", { name: "Mark selfed" }));
    userEvent.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onMark).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("disables the button above 1000 ticked and says how many to untick", () => {
    renderWithProviders(<SelfBulkBar count={1003} isMobile onClear={jest.fn()} onMark={jest.fn()} />);
    expect(screen.getByRole("button", { name: "Mark selfed" })).toBeDisabled();
    expect(screen.getByText("You can mark up to 1000 plants at a time. Untick 3.")).toBeInTheDocument();
  });
});
