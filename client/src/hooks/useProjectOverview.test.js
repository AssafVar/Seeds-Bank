import { act, renderHook, waitFor } from "@testing-library/react";
import useProjectOverview from "./useProjectOverview";
import * as api from "../services/serverCalls";

jest.mock("../services/serverCalls", () => ({ getProjectOverview: jest.fn() }));

const overview = (name = "P", lines = [{ id: 1, name: "Roma-A" }]) => ({ projectHeaders: { project_name: name }, lines });

beforeEach(() => {
  jest.resetAllMocks();
  api.getProjectOverview.mockResolvedValue(overview());
});

const setup = (initial = { userId: "u1", projectId: "p1" }) =>
  renderHook((props) => useProjectOverview(props), { initialProps: initial });

describe("useProjectOverview", () => {
  it("loads the headers and lines with one call", async () => {
    const { result, rerender } = setup();
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.headers).toEqual({ project_name: "P" });
    expect(result.current.lines).toHaveLength(1);
    rerender({ userId: "u1", projectId: "p1" });
    expect(api.getProjectOverview).toHaveBeenCalledTimes(1);
    expect(api.getProjectOverview).toHaveBeenCalledWith("u1", "p1");
  });

  it.each([[403], [404]])("maps %i to no-access without the response body", async (code) => {
    api.getProjectOverview.mockRejectedValue({ response: { status: code, data: { message: "secret detail" } } });
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.loadError).toEqual({ kind: "no-access", status: code });
    expect(JSON.stringify(result.current.loadError)).not.toContain("secret");
  });

  it("maps a 500 and a network error to failed", async () => {
    api.getProjectOverview.mockRejectedValueOnce({ response: { status: 500, data: { message: "secret" } } });
    const first = setup();
    await waitFor(() => expect(first.result.current.status).toBe("error"));
    expect(first.result.current.loadError).toEqual({ kind: "failed", status: 500 });
    api.getProjectOverview.mockRejectedValueOnce(new Error("boom"));
    const second = setup();
    await waitFor(() => expect(second.result.current.status).toBe("error"));
    expect(second.result.current.loadError.kind).toBe("failed");
  });

  it("retry loads again after a failure", async () => {
    api.getProjectOverview.mockRejectedValueOnce(new Error("offline"));
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("error"));
    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(api.getProjectOverview).toHaveBeenCalledTimes(2);
  });

  it("reload refreshes the data quietly, without going back to loading", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    api.getProjectOverview.mockResolvedValue(overview("Renamed", []));
    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.status).toBe("ready");
    expect(result.current.headers.project_name).toBe("Renamed");
    expect(result.current.lines).toEqual([]);
  });

  it("setLines updates the lines in place", async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.setLines((prev) => [...prev, { id: 2, name: "New" }]));
    expect(result.current.lines.map((l) => l.id)).toEqual([1, 2]);
  });

  it("loads again, from a clean state, when the project id changes", async () => {
    const { result, rerender } = setup();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    api.getProjectOverview.mockResolvedValue(overview("Other", []));
    rerender({ userId: "u1", projectId: "p2" });
    expect(result.current.status).toBe("loading");
    expect(result.current.headers).toBeNull();
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(api.getProjectOverview).toHaveBeenLastCalledWith("u1", "p2");
    expect(result.current.headers.project_name).toBe("Other");
  });
});
