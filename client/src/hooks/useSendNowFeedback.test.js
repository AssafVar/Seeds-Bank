import React from "react";
import { act, renderHook } from "@testing-library/react";
import useSendNowFeedback, { STILL_NO_SIGNAL } from "./useSendNowFeedback";

const strict = ({ children }) => <React.StrictMode>{children}</React.StrictMode>;

describe("useSendNowFeedback", () => {
  it("under StrictMode (development) still reports a failed attempt", async () => {
    const sendNow = jest.fn(async () => ({ sent: false, status: "offline", retried: false }));
    const { result } = renderHook(() => useSendNowFeedback(sendNow), { wrapper: strict });
    await act(async () => {
      await result.current.run();
    });
    expect(STILL_NO_SIGNAL).toBe("Still no signal. Items stay on this phone.");
    expect(result.current.stillOffline).toBe(true);
    expect(result.current.busy).toBe(false);
  });

  it.each([
    ["the server could not be reached (retried)", { sent: false, status: "online", retried: true }, true],
    ["something was sent", { sent: true, status: "offline", retried: false }, false],
    ["online and nothing retried", { sent: false, status: "online", retried: false }, false],
  ])("%s", async (_n, outcome, shown) => {
    const { result } = renderHook(() => useSendNowFeedback(async () => outcome), { wrapper: strict });
    await act(async () => {
      await result.current.run();
    });
    expect(result.current.stillOffline).toBe(shown);
  });

  it("clears after about 6 seconds", async () => {
    jest.useFakeTimers();
    try {
      const { result } = renderHook(() => useSendNowFeedback(async () => ({ sent: false, status: "offline" })));
      await act(async () => {
        await result.current.run();
      });
      expect(result.current.stillOffline).toBe(true);
      act(() => {
        jest.advanceTimersByTime(6100);
      });
      expect(result.current.stillOffline).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
