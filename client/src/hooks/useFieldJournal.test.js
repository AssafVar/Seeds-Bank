import { act, renderHook, waitFor } from "@testing-library/react";
import useFieldJournal from "./useFieldJournal";
import * as api from "../services/serverCalls";
import { makeLog, makePage } from "../test-utils/fieldFixtures";

jest.mock("../services/serverCalls", () => ({ getFieldWorkLogs: jest.fn(), deleteFieldWorkLog: jest.fn() }));

const ids = { userId: "u1", projectId: "5", fieldId: 9, includeSubFields: true };
beforeEach(() => jest.resetAllMocks());

const load = async (pages) => {
  api.getFieldWorkLogs.mockResolvedValue(pages);
  const utils = renderHook(() => useFieldJournal(ids));
  await waitFor(() => expect(utils.result.current.status).toBe("ready"));
  return utils;
};

describe("useFieldJournal", () => {
  it("loads the first page with totals and asks for sub-fields", async () => {
    const { result } = await load(makePage([makeLog()]));
    expect(api.getFieldWorkLogs).toHaveBeenCalledWith("u1", "5", 9, { includeSubFields: true, page: 1, pageSize: 20 });
    expect(result.current.items).toHaveLength(1);
    expect(result.current.totalHours).toBe(3);
    expect(result.current.totalCost).toBe(60);
  });

  it("reports an error and retries", async () => {
    api.getFieldWorkLogs.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce(makePage([]));
    const { result } = renderHook(() => useFieldJournal(ids));
    await waitFor(() => expect(result.current.status).toBe("error"));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe("ready"));
  });

  it("appends the next page without duplicates", async () => {
    const first = makePage([makeLog({ id: 1 })], { totalPages: 2, totalCount: 2 });
    const { result } = await load(first);
    expect(result.current.hasMore).toBe(true);
    api.getFieldWorkLogs.mockResolvedValue(makePage([makeLog({ id: 1 }), makeLog({ id: 2 })], { page: 2, totalPages: 2 }));
    await act(() => result.current.loadMore());
    expect(api.getFieldWorkLogs).toHaveBeenLastCalledWith("u1", "5", 9, { includeSubFields: true, page: 2, pageSize: 20 });
    expect(result.current.items.map((l) => l.id)).toEqual([1, 2]);
    expect(result.current.hasMore).toBe(false);
  });

  it("puts a new entry first and bumps the totals", async () => {
    const { result } = await load(makePage([makeLog()]));
    act(() => result.current.add(makeLog({ id: 2, hoursWorked: 2, cost: 40 })));
    expect(result.current.items.map((l) => l.id)).toEqual([2, 1]);
    expect(result.current.totalHours).toBe(5);
    expect(result.current.totalCost).toBe(100);
  });

  it("hides a deleted row at once but calls the server only when the window closes", async () => {
    api.deleteFieldWorkLog.mockResolvedValue(true);
    const { result } = await load(makePage([makeLog()]));
    act(() => result.current.requestDelete(result.current.items[0]));
    expect(result.current.items).toHaveLength(0);
    expect(result.current.totalHours).toBe(0);
    expect(api.deleteFieldWorkLog).not.toHaveBeenCalled();
    act(() => result.current.confirmDelete());
    await waitFor(() => expect(api.deleteFieldWorkLog).toHaveBeenCalledWith("u1", "5", 91, 1));
    await waitFor(() => expect(result.current.totalCount).toBe(0));
  });

  it("restores the row on Undo and never calls the server", async () => {
    const { result } = await load(makePage([makeLog()]));
    act(() => result.current.requestDelete(result.current.items[0]));
    act(() => result.current.undoDelete());
    expect(result.current.items).toHaveLength(1);
    expect(result.current.totalHours).toBe(3);
    expect(api.deleteFieldWorkLog).not.toHaveBeenCalled();
  });

  it("restores the row with a notice when the delete fails", async () => {
    api.deleteFieldWorkLog.mockResolvedValue(false);
    const { result } = await load(makePage([makeLog()]));
    act(() => result.current.requestDelete(result.current.items[0]));
    act(() => result.current.confirmDelete());
    await waitFor(() => expect(result.current.notice).toMatch(/Could not delete/));
    expect(result.current.items).toHaveLength(1);
  });

  it("finishes a waiting delete when another starts, and when it unmounts", async () => {
    api.deleteFieldWorkLog.mockResolvedValue(true);
    const { result, unmount } = await load(makePage([makeLog({ id: 1 }), makeLog({ id: 2 })]));
    act(() => result.current.requestDelete(result.current.items[0]));
    act(() => result.current.requestDelete(result.current.items[0]));
    expect(api.deleteFieldWorkLog).toHaveBeenCalledTimes(1);
    unmount();
    expect(api.deleteFieldWorkLog).toHaveBeenCalledTimes(2);
  });

  it("commits the first and keeps the second pending when two deletes land in one tick", async () => {
    api.deleteFieldWorkLog.mockResolvedValue(true);
    const { result } = await load(makePage([makeLog({ id: 1 }), makeLog({ id: 2 })]));
    const [first, second] = result.current.items;
    act(() => {
      result.current.requestDelete(first);
      result.current.requestDelete(second);
    });
    expect(api.deleteFieldWorkLog).toHaveBeenCalledTimes(1);
    expect(api.deleteFieldWorkLog).toHaveBeenLastCalledWith("u1", "5", first.fieldId, 1);
    expect(result.current.items).toHaveLength(0);

    act(() => result.current.confirmDelete());
    await waitFor(() => expect(api.deleteFieldWorkLog).toHaveBeenCalledTimes(2));
    expect(api.deleteFieldWorkLog).toHaveBeenLastCalledWith("u1", "5", second.fieldId, 2);
  });

  it("drops a stale response after the field changed", async () => {
    let resolveOld;
    api.getFieldWorkLogs.mockImplementationOnce(() => new Promise((r) => (resolveOld = r)));
    api.getFieldWorkLogs.mockResolvedValueOnce(makePage([makeLog({ id: 9, workerName: "New" })]));
    const { result, rerender } = renderHook((p) => useFieldJournal(p), { initialProps: ids });
    rerender({ ...ids, fieldId: 10 });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => resolveOld(makePage([makeLog({ id: 1, workerName: "Old" })])));
    expect(result.current.items[0].workerName).toBe("New");
  });
});
