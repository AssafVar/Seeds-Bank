import { act, renderHook, waitFor } from "@testing-library/react";
import useHomeSummary from "./useHomeSummary";
import * as api from "../services/serverCalls";

jest.mock("../services/serverCalls", () => ({ getHomeSummary: jest.fn() }));

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

beforeEach(() => jest.resetAllMocks());

describe("useHomeSummary", () => {
  it("loads the summary for the user", async () => {
    api.getHomeSummary.mockResolvedValue({ projectCount: 2 });
    const { result } = renderHook(() => useHomeSummary("u1"));
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual({ projectCount: 2 });
    expect(api.getHomeSummary).toHaveBeenCalledTimes(1);
    expect(api.getHomeSummary).toHaveBeenCalledWith("u1");
  });

  it("reports an error, and retry loads again", async () => {
    api.getHomeSummary.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ projectCount: 1 });
    const { result } = renderHook(() => useHomeSummary("u1"));
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.data).toBeNull();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.data).toEqual({ projectCount: 1 });
  });

  it("ignores a stale response that arrives after a newer one", async () => {
    const first = deferred();
    const second = deferred();
    api.getHomeSummary.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useHomeSummary("u1"));
    act(() => result.current.retry());
    await act(async () => second.resolve({ projectCount: 2 }));
    await waitFor(() => expect(result.current.data).toEqual({ projectCount: 2 }));
    await act(async () => first.resolve({ projectCount: 99 }));
    expect(result.current.data).toEqual({ projectCount: 2 });
  });

  it("ignores a response for the previous user", async () => {
    const first = deferred();
    api.getHomeSummary.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ projectCount: 5 });
    const { result, rerender } = renderHook(({ id }) => useHomeSummary(id), { initialProps: { id: "u1" } });
    rerender({ id: "u2" });
    await waitFor(() => expect(result.current.data).toEqual({ projectCount: 5 }));
    await act(async () => first.reject(new Error("late")));
    expect(result.current.status).toBe("ready");
  });
});
