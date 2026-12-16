import { act } from "@testing-library/react";
import { createUploadQueue } from "./photoUploadQueue";

const ctx = { userId: "u1", projectId: "p1", plantId: "pl-1", tag: "A-014" };
const file = () => new File(["x"], "a.jpg", { type: "image/jpeg" });
const blob = new Blob(["x"], { type: "image/jpeg" });
const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); });

const make = (over = {}) => {
  let n = 0;
  return createUploadQueue({
    upload: jest.fn(),
    prepare: jest.fn(async () => ({ blob, width: 1, height: 1 })),
    toPreview: jest.fn(async () => "data:preview"),
    newId: () => `id-${(n += 1)}`,
    today: () => "2026-12-15",
    ...over,
  });
};

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe("createUploadQueue", () => {
  it("sends a prepared picture with its own id and the date", async () => {
    const upload = jest.fn().mockResolvedValue({ photoId: "id-1" });
    const queue = make({ upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(upload).toHaveBeenCalledWith({ userId: "u1", projectId: "p1", plantId: "pl-1" }, expect.objectContaining({ photoId: "id-1", takenOn: "2026-12-15" }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("lets go of the original file once the shrunk picture exists, and Retry still sends the blob", async () => {
    const upload = jest.fn().mockRejectedValueOnce({ response: { status: 503, data: { code: "uploads_disabled" } } }).mockResolvedValue({ photoId: "id-1" });
    const queue = make({ upload });
    queue.add(ctx, [file()]);
    await settle();
    const [failed] = queue.getAll();
    expect(failed.status).toBe("failed");
    expect(failed.file).toBeNull();
    expect(failed.blob).toBe(blob);
    queue.retry(failed.id);
    await act(async () => { jest.advanceTimersByTime(4000); });
    await settle();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(upload.mock.calls[1][1].file).toBe(blob);
  });

  it("refuses a picture that belongs to a different signed-in user", async () => {
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ upload, getUserId: () => "u2" });
    queue.add(ctx, [file()]);
    await settle();
    expect(upload).not.toHaveBeenCalled();
    expect(queue.getAll()).toEqual([]);
  });

  it("sends it when the signed-in user is the owner", async () => {
    const upload = jest.fn().mockResolvedValue({});
    const queue = make({ upload, getUserId: () => "u1" });
    queue.add(ctx, [file()]);
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("dispose stops a pending retry, aborts the send in flight and drops every tile", async () => {
    const upload = jest.fn()
      .mockRejectedValueOnce({ response: { status: 503, data: { code: "image_busy" }, headers: { "retry-after": "5" } } })
      .mockImplementation(() => new Promise(() => {}));
    const queue = make({ upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(queue.getAll()[0].status).toBe("waiting");

    queue.dispose();
    act(() => { jest.advanceTimersByTime(60000); });
    await settle();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(queue.getAll()).toEqual([]);
    expect(queue.add(ctx, [file()])).toEqual([]);
  });

  it("dispose aborts the request that is on its way", async () => {
    let signal;
    const upload = jest.fn((c, d, o) => { signal = o.signal; return new Promise(() => {}); });
    const queue = make({ upload });
    queue.add(ctx, [file()]);
    await settle();
    expect(signal.aborted).toBe(false);
    queue.dispose();
    expect(signal.aborted).toBe(true);
  });
});
