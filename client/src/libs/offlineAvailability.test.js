import { createOfflineAvailability } from "./offlineAvailability";

const USER = "A".repeat(22);

describe("offlineAvailability", () => {
  it("is unknown until checked, and ignores an invalid user id", async () => {
    const probe = jest.fn();
    const store = createOfflineAvailability({ probe });
    expect(store.getSnapshot(USER).status).toBe("unknown");
    await store.ensure("u1");
    expect(probe).not.toHaveBeenCalled();
    expect(store.getSnapshot("u1").status).toBe("unknown");
  });

  it("is available when the scratch write works, and closes the store it opened", async () => {
    const close = jest.fn();
    const probe = jest.fn().mockResolvedValue({ available: true, store: { close } });
    const store = createOfflineAvailability({ probe });
    const listener = jest.fn();
    store.subscribe(listener);
    await store.ensure(USER);
    expect(store.getSnapshot(USER)).toMatchObject({ status: "available" });
    expect(close).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalled();
  });

  it("checks each user once", async () => {
    const probe = jest.fn().mockResolvedValue({ available: false, reason: "unavailable" });
    const store = createOfflineAvailability({ probe });
    await Promise.all([store.ensure(USER), store.ensure(USER)]);
    await store.ensure(USER);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot(USER)).toMatchObject({ status: "unavailable", reason: "unavailable" });
  });

  it("remembers the dismissed warning for the visit, for that user only", async () => {
    const probe = jest.fn().mockResolvedValue({ available: false, reason: "unavailable" });
    const store = createOfflineAvailability({ probe });
    await store.ensure(USER);
    expect(store.getSnapshot(USER).dismissed).toBe(false);
    store.dismissWarning(USER);
    expect(store.getSnapshot(USER).dismissed).toBe(true);
    await store.ensure("B".repeat(22));
    expect(store.getSnapshot("B".repeat(22)).dismissed).toBe(false);
    store.dismissWarning("not valid");
    expect(store.getSnapshot("B".repeat(22)).dismissed).toBe(false);
  });

  it("writes nothing to browser storage", async () => {
    const probe = jest.fn().mockResolvedValue({ available: false, reason: "unavailable" });
    const store = createOfflineAvailability({ probe });
    await store.ensure(USER);
    store.dismissWarning(USER);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
