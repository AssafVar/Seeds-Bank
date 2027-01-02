import { act, renderHook } from "@testing-library/react";
import { httpError } from "../test-utils/aiFixtures";
import * as api from "../services/serverCalls";
import { aiRunStore } from "../libs/aiRunStore";
import useAiRun, { useAiPlantChip } from "./useAiRun";

jest.mock("../services/serverCalls", () =>
  require("../test-utils/serverCallsMock").mockServerCalls(["getLatestPlantAiRun", "getAiRun", "startPlantSuggestions", "retryAiRun", "cancelAiRun"])
);

const run = (over = {}) => ({ id: "r1", kind: "plant", status: "running", total: 1, done: 0, failed: 0, skipped: 0, queuedAhead: 0, traitIds: [1], ...over });
const args = { userId: "u1", projectId: "p1", plantId: "pl1" };
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};
const tick = async (ms) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
};
const setHidden = (hidden) => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
};

beforeEach(() => {
  jest.useFakeTimers();
  setHidden(false);
});
afterEach(() => {
  aiRunStore.reset();
  jest.useRealTimers();
  jest.resetAllMocks();
  setHidden(false);
});

describe("useAiRun", () => {
  it("reads the plant's newest run on mount and reports none as null", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(null);
    const { result } = renderHook(() => useAiRun(args));
    expect(result.current.phase).toBe("loading");
    await flush();
    expect(result.current.phase).toBe("ready");
    expect(result.current.run).toBeNull();
    expect(api.getAiRun).not.toHaveBeenCalled();
  });

  it("polls every 5 seconds while the run is queued or running, and stops at a final status", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "queued", queuedAhead: 2 }));
    api.getAiRun.mockResolvedValueOnce(run({ status: "running" })).mockResolvedValueOnce(run({ status: "done", done: 1 }));
    const { result } = renderHook(() => useAiRun(args));
    await flush();
    expect(result.current.run.status).toBe("queued");
    await tick(4900);
    expect(api.getAiRun).not.toHaveBeenCalled();
    await tick(200);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    expect(api.getAiRun).toHaveBeenCalledWith("u1", "p1", "r1");
    expect(result.current.run.status).toBe("running");
    await tick(5000);
    expect(result.current.run.status).toBe("done");
    await tick(60000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("polls every 30 seconds while the AI is not answering or the daily limit is reached", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "waiting_for_ai" }));
    api.getAiRun.mockResolvedValue(run({ status: "paused_cap" }));
    renderHook(() => useAiRun(args));
    await flush();
    await tick(29000);
    expect(api.getAiRun).not.toHaveBeenCalled();
    await tick(1500);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    await tick(29000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    await tick(2000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("does not poll while the page is hidden and catches up when it is shown again, on focus and when back online", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run());
    api.getAiRun.mockResolvedValue(run());
    renderHook(() => useAiRun(args));
    await flush();
    setHidden(true);
    await tick(20000);
    expect(api.getAiRun).not.toHaveBeenCalled();
    setHidden(false);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await flush();
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    await flush();
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await flush();
    expect(api.getAiRun).toHaveBeenCalledTimes(3);
  });

  it("stops polling for good on a 401 and keeps polling after another failure", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run());
    api.getAiRun.mockRejectedValueOnce(httpError(500, {})).mockRejectedValueOnce(httpError(401, {}));
    const { result } = renderHook(() => useAiRun(args));
    await flush();
    await tick(5000);
    expect(result.current.pollError).toBe(true);
    await tick(5000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
    await tick(60000);
    expect(api.getAiRun).toHaveBeenCalledTimes(2);
  });

  it("stops polling for good on a 403", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run());
    api.getAiRun.mockRejectedValue(httpError(403, {}));
    renderHook(() => useAiRun(args));
    await flush();
    await tick(5000);
    await tick(60000);
    expect(api.getAiRun).toHaveBeenCalledTimes(1);
  });

  it("asks only every 30 seconds after three failures in a row", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run());
    api.getAiRun.mockRejectedValue(httpError(502, {}));
    renderHook(() => useAiRun(args));
    await flush();
    await tick(5000);
    await tick(5000);
    await tick(5000);
    expect(api.getAiRun).toHaveBeenCalledTimes(3);
    await tick(10000);
    expect(api.getAiRun).toHaveBeenCalledTimes(3);
    await tick(21000);
    expect(api.getAiRun).toHaveBeenCalledTimes(4);
  });

  it("stops polling when the last screen using the run goes away", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run());
    api.getAiRun.mockResolvedValue(run());
    const { unmount } = renderHook(() => useAiRun(args));
    await flush();
    unmount();
    await tick(30000);
    expect(api.getAiRun).not.toHaveBeenCalled();
  });

  it("start, retry and cancel go to the server and hand back only the error code", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(null);
    api.startPlantSuggestions.mockResolvedValueOnce(run({ status: "queued" })).mockRejectedValueOnce(httpError(409, { code: "no_photos", message: "free text" }));
    const { result } = renderHook(() => useAiRun(args));
    await flush();
    let out;
    await act(async () => {
      out = await result.current.start();
    });
    expect(out).toEqual({ ok: true });
    expect(api.startPlantSuggestions).toHaveBeenCalledWith("u1", "p1", "pl1", undefined);
    expect(result.current.run.status).toBe("queued");
    await act(async () => {
      out = await result.current.start();
    });
    expect(out).toEqual({ ok: false, status: 409, code: "no_photos" });
    api.cancelAiRun.mockResolvedValue();
    await act(async () => {
      await result.current.cancel(result.current.run);
    });
    expect(api.cancelAiRun).toHaveBeenCalledWith("u1", "p1", "r1");
    expect(result.current.run.status).toBe("cancelled");
    api.retryAiRun.mockResolvedValue(run({ status: "queued" }));
    await act(async () => {
      await result.current.retry("r1");
    });
    expect(result.current.run.status).toBe("queued");
  });

  it("a second screen of the same plant shares the run (leave and return restores it)", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "queued" }));
    const first = renderHook(() => useAiRun(args));
    await flush();
    first.unmount();
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "running", done: 0 }));
    const second = renderHook(() => useAiRun(args));
    await flush();
    expect(second.result.current.run.status).toBe("running");
  });
});

describe("useAiPlantChip", () => {
  const listed = { projectId: "p1", plantId: "pl1" };

  it("shows Suggestions ready from the server's count alone, and follows each fresh copy of the plant", () => {
    const chip = renderHook(({ plant }) => useAiPlantChip(plant), { initialProps: { plant: { ...listed, pendingSuggestions: 2 } } });
    expect(chip.result.current).toBe("Suggestions ready");
    expect(api.getLatestPlantAiRun).not.toHaveBeenCalled(); // no call per listed plant
    expect(api.getAiRun).not.toHaveBeenCalled();
    chip.rerender({ plant: { ...listed, pendingSuggestions: 0 } });
    expect(chip.result.current).toBeNull();
    act(() => aiRunStore.setPending("p1|pl1", 1)); // the sheet counted one
    expect(chip.result.current).toBe("Suggestions ready");
    chip.rerender({ plant: { ...listed, pendingSuggestions: 0 } }); // the same number, but newer
    expect(chip.result.current).toBeNull();
  });

  it("a finished run with nothing left to decide shows nothing", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    const plant = { ...listed, pendingSuggestions: 0 };
    const chip = renderHook(() => useAiPlantChip(plant));
    renderHook(() => useAiRun(args));
    await flush();
    expect(chip.result.current).toBeNull();
  });

  it("a count read before the run ended does not hide what the run wrote", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "running" }));
    const plant = { ...listed, pendingSuggestions: 0 };
    const chip = renderHook(() => useAiPlantChip(plant));
    renderHook(() => useAiRun(args));
    await flush();
    expect(chip.result.current).toBe("AI is looking");
    api.getAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    await tick(5000);
    expect(chip.result.current).toBe("Suggestions ready");
  });

  it("names where the run is, and says nothing for a plant with none", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "queued" }));
    const chip = renderHook(() => useAiPlantChip(listed));
    expect(chip.result.current).toBeNull();
    const view = renderHook(() => useAiRun(args));
    await flush();
    expect(chip.result.current).toBe("In queue");
    api.getAiRun.mockResolvedValue(run({ status: "running" }));
    await tick(5000);
    expect(chip.result.current).toBe("AI is looking");
    api.getAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    await tick(5000);
    expect(chip.result.current).toBe("Suggestions ready");
    act(() => view.result.current.setPending(0));
    expect(chip.result.current).toBeNull();
  });

  it("a new check forgets the count of the last one, so 'Suggestions ready' shows when it ends while the sheet is closed", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "done", done: 1 }));
    const chip = renderHook(() => useAiPlantChip(listed));
    const view = renderHook(() => useAiRun(args));
    await flush();
    act(() => view.result.current.setPending(0)); // the sheet saw nothing waiting
    expect(chip.result.current).toBeNull();
    api.startPlantSuggestions.mockResolvedValue(run({ id: "r2", status: "queued" }));
    await act(async () => {
      await view.result.current.start();
    });
    expect(chip.result.current).toBe("In queue");
    view.unmount(); // the sheet is closed
    api.getAiRun.mockResolvedValue(run({ id: "r2", status: "done", done: 1 }));
    await tick(5000);
    expect(chip.result.current).toBe("Suggestions ready");
  });

  it("says In queue, not AI is looking, while the run waits for the AI or the daily limit", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "waiting_for_ai" }));
    const chip = renderHook(() => useAiPlantChip(listed));
    renderHook(() => useAiRun(args));
    await flush();
    expect(chip.result.current).toBe("In queue");
    api.getAiRun.mockResolvedValue(run({ status: "paused_cap" }));
    await tick(30000);
    expect(chip.result.current).toBe("In queue");
  });

  it("an answer that comes back after a reset (another person signed in) is dropped", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(null);
    let release;
    api.startPlantSuggestions.mockReturnValue(new Promise((r) => (release = r)));
    const chip = renderHook(() => useAiPlantChip(listed));
    const view = renderHook(() => useAiRun(args));
    await flush();
    let started;
    act(() => {
      started = view.result.current.start();
    });
    act(() => aiRunStore.reset());
    await act(async () => {
      release(run({ status: "queued" }));
      await started;
    });
    expect(chip.result.current).toBeNull();
    expect(view.result.current.run).toBeNull();
    // the same for the newest-run read that was still on its way
    let late;
    api.getLatestPlantAiRun.mockReturnValue(new Promise((r) => (late = r)));
    act(() => {
      aiRunStore.loadLatest(args);
    });
    act(() => aiRunStore.reset());
    await act(async () => {
      late(run({ status: "queued" }));
    });
    expect(chip.result.current).toBeNull();
  });

  it("forgets every run when the store is reset (another person signs in)", async () => {
    api.getLatestPlantAiRun.mockResolvedValue(run({ status: "queued" }));
    const chip = renderHook(() => useAiPlantChip(listed));
    renderHook(() => useAiRun(args));
    await flush();
    expect(chip.result.current).toBe("In queue");
    act(() => aiRunStore.reset());
    expect(chip.result.current).toBeNull();
    api.getAiRun.mockResolvedValue(run());
    await tick(30000);
    expect(api.getAiRun).not.toHaveBeenCalled();
  });
});
