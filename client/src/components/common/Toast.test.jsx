import { act, render, screen } from "@testing-library/react";
import ColorModeProvider from "../ColorModeProvider";
import Toast from "./Toast.jsx";

const show = (toast, onClose) => render(<ColorModeProvider><Toast toast={toast} onClose={onClose} /></ColorModeProvider>);

describe("Toast", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it("hides a toast with an action after 8 seconds by default", () => {
    const onClose = jest.fn();
    show({ message: "Saved", severity: "success", action: { label: "Undo", onClick: jest.fn() }, key: 1 }, onClose);
    act(() => { jest.advanceTimersByTime(7900); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(200); });
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps an Undo toast for 10 seconds when asked", () => {
    const onClose = jest.fn();
    show({ message: "2 plants marked Keep.", severity: "success", action: { label: "Undo", onClick: jest.fn() }, duration: 10000, key: 1 }, onClose);
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(9900); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(200); });
    expect(onClose).toHaveBeenCalled();
  });
});
