import { act, renderHook } from "@testing-library/react";
import { aiRun } from "../test-utils/aiFixtures";
import * as api from "../services/serverCalls";
import usePopulationAiRun from "./usePopulationAiRun";

jest.mock("../services/serverCalls", () => require("../test-utils/serverCallsMock").mockServerCalls(["getAiRun"]));

const setHidden = (hidden) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};
const tick = async (ms) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});
afterEach(() => {
  jest.useRealTimers();
  jest.resetAllMocks();
});

const render = (seed) => renderHook(({ s }) => usePopulationAiRun({ userId: "u1", projectId: "p1", seed: s }), { initialProps: { s: seed } });

describe("usePopulationAiRun", () => {
  it("reads an active run every 5 seconds and shows the newest copy", async () => {
    const seed = aiRun({ status: "running", done: 1 });
    api.getAiRun.mockResolvedValue(aiRun({ status: "running", done: 2 }));
    const { result } = render(seed);
    expect(result.current.run.done).toBe(1);
    await tick(4900);
    expect(api.getAiRun).not.toHaveBeenCalled();
    await tick(200);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    expect(api.getAiRun).toHaveBeenCalledWith("u1", "p1", seed.id);
    expect(result.current.run.done).toBe(2);
    await tick(5000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("slows to every 30 seconds for waiting_for_ai and paused_cap", async () => {
    api.getAiRun.mockResolvedValue(aiRun({ status: "paused_cap" }));
    render(aiRun({ status: "paused_cap" }));
    await tick(29000);
    expect(api.getAiRun).not.toHaveBeenCalled();
    await tick(1500);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    await tick(30000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("goes from 5 s to 30 s when the run turns waiting_for_ai", async () => {
    api.getAiRun.mockResolvedValueOnce(aiRun({ status: "waiting_for_ai" })).mockResolvedValue(aiRun({ status: "waiting_for_ai" }));
    render(aiRun({ status: "running" }));
    await tick(5000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    await tick(10000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    await tick(20000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("stops on a terminal status", async () => {
    api.getAiRun.mockResolvedValue(aiRun({ status: "done", done: 56 }));
    const { result } = render(aiRun({ status: "running" }));
    await tick(5000);
    expect(result.current.run.status).toBe("done");
    await tick(120000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
  });

  it("does not poll a seed that is already terminal", async () => {
    render(aiRun({ status: "awaiting_approval" }));
    await tick(60000);
    expect(api.getAiRun).not.toHaveBeenCalled();
  });

  it("pauses while the tab is hidden and reads at once when it is shown again", async () => {
    api.getAiRun.mockResolvedValue(aiRun({ status: "running" }));
    render(aiRun({ status: "running" }));
    setHidden(true);
    await tick(60000);
    expect(api.getAiRun).not.toHaveBeenCalled();
    setHidden(false);
    await tick(0);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
  });

  it("resumes at once on focus and on coming back online", async () => {
    api.getAiRun.mockResolvedValue(aiRun({ status: "running" }));
    render(aiRun({ status: "running" }));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await tick(0);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await tick(0);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("does not read on focus when the run is terminal or the tab is hidden", async () => {
    render(aiRun({ status: "done" }));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await tick(0);
    expect(api.getAiRun).not.toHaveBeenCalled();
  });

  it("keeps the last copy and tries again when a read fails; a 404 stops with 'gone'", async () => {
    api.getAiRun.mockRejectedValueOnce({ response: { status: 503 } }).mockRejectedValue({ response: { status: 404 } });
    const { result } = render(aiRun({ status: "running", done: 3 }));
    await tick(5000);
    expect(result.current.error).toBe("failed");
    expect(result.current.run.done).toBe(3);
    await tick(5000);
    expect(result.current.error).toBe("gone");
    await tick(60000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("a new seed replaces the run that was followed and stops the old timer", async () => {
    api.getAiRun.mockResolvedValue(aiRun({ status: "running" }));
    const { result, rerender, unmount } = render(aiRun({ status: "running" }));
    const next = aiRun({ id: "33333333-3333-4333-8333-333333333333", status: "queued" });
    rerender({ s: next });
    expect(result.current.run.id).toBe(next.id);
    await tick(5000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    expect(api.getAiRun).toHaveBeenCalledWith("u1", "p1", next.id);
    unmount();
    await tick(60000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
  });

  it("no seed, no call", async () => {
    const { result } = render(null);
    await tick(60000);
    expect(result.current.run).toBeNull();
    expect(api.getAiRun).not.toHaveBeenCalled();
  });

  it("401 and 403 are final: no more reads, not even on focus or online", async () => {
    for (const status of [401, 403]) {
      api.getAiRun.mockReset();
      api.getAiRun.mockRejectedValue({ response: { status } });
      const { result, unmount } = render(aiRun({ status: "running" }));
      await tick(5000);
      expect(result.current.error).toBe("denied");
      await tick(120000);
      act(() => {
        window.dispatchEvent(new Event("focus"));
        window.dispatchEvent(new Event("online"));
      });
      await tick(60000);
      expect(api.getAiRun).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it("a 404 is latched too: focus and online do not read again", async () => {
    api.getAiRun.mockRejectedValue({ response: { status: 404 } });
    const { result } = render(aiRun({ status: "running" }));
    await tick(5000);
    expect(result.current.error).toBe("gone");
    act(() => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("online"));
    });
    await tick(60000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
  });

  it("after 3 failures in a row it waits 30 s between reads", async () => {
    api.getAiRun.mockRejectedValue({ response: { status: 503 } });
    render(aiRun({ status: "running" }));
    await tick(5000);
    await tick(5000);
    await tick(5000);
    expect(api.getAiRun).toHaveBeenCalledTimes(3);
    await tick(10000);
    expect(api.getAiRun).toHaveBeenCalledTimes(3);
    await tick(21000);
    expect(api.getAiRun).toHaveBeenCalledTimes(4);
  });
});
