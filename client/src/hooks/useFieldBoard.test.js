import { act, renderHook, waitFor } from "@testing-library/react";
import useFieldBoard from "./useFieldBoard";
import * as api from "../services/serverCalls";

jest.mock("../services/serverCalls", () => ({ getFieldBoard: jest.fn(), getRecentWorkLogs: jest.fn() }));

const deferred = () => {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

beforeEach(() => {
  jest.resetAllMocks();
  api.getRecentWorkLogs.mockResolvedValue([{ id: 1 }]);
});

describe("useFieldBoard", () => {
  it("loads the board and the latest work together", async () => {
    api.getFieldBoard.mockResolvedValue({ totalCount: 2 });
    const { result } = renderHook(() => useFieldBoard({ userId: "u1", projectId: "p1", page: 2, pageSize: 20, logLimit: 5 }));

    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.board).toEqual({ totalCount: 2 });
    expect(result.current.logs).toEqual([{ id: 1 }]);
    expect(api.getFieldBoard).toHaveBeenCalledWith("u1", { projectId: "p1", page: 2, pageSize: 20 });
    expect(api.getRecentWorkLogs).toHaveBeenCalledWith("u1", { projectId: "p1", limit: 5 });
  });

  it("reports an error when either read fails, and retry loads again", async () => {
    api.getFieldBoard.mockResolvedValue({ totalCount: 1 });
    api.getRecentWorkLogs.mockRejectedValueOnce(new Error("down")).mockResolvedValue([]);
    const { result } = renderHook(() => useFieldBoard({ userId: "u1" }));

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.board).toBeNull();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });

  it("does not load while disabled", () => {
    renderHook(() => useFieldBoard({ userId: "u1", enabled: false }));

    expect(api.getFieldBoard).not.toHaveBeenCalled();
  });

  it("keeps the shown board while the next page loads and drops a stale answer", async () => {
    const first = deferred();
    const second = deferred();
    api.getFieldBoard.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(({ page }) => useFieldBoard({ userId: "u1", page }), { initialProps: { page: 1 } });

    rerender({ page: 2 });
    await act(async () => second.resolve({ page: 2 }));
    await waitFor(() => expect(result.current.board).toEqual({ page: 2 }));
    await act(async () => first.resolve({ page: 1 }));

    expect(result.current.board).toEqual({ page: 2 });
  });
});
