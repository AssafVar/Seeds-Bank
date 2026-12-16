import {
  OfflineFutureVersionError,
  classifyItemRecord,
  estimate,
  isQuotaError,
  isValidUserId,
  probeStorage,
  requestPersistence,
  resetPersistenceMemory,
} from "./offlineStorage";

describe("isValidUserId", () => {
  it("accepts 22 url-safe characters only", () => {
    expect(isValidUserId("AAAAAAAAAAAAAAAAAAAAAA")).toBe(true);
    expect(isValidUserId("abc_DEF-123456789012ab")).toBe(true);
    expect(isValidUserId("short")).toBe(false);
    expect(isValidUserId("AAAAAAAAAAAAAAAAAAAAAAA")).toBe(false);
    expect(isValidUserId("AAAAAAAAAAAAAAAAAAAA/.")).toBe(false);
    expect(isValidUserId("AAAAAAAAAAAAAAAAAAAAA\n")).toBe(false);
    expect(isValidUserId(null)).toBe(false);
    expect(isValidUserId(12345678901234567890123)).toBe(false);
  });
});

describe("isQuotaError", () => {
  it.each([
    [{ name: "QuotaExceededError" }],
    [{ code: 22 }],
    [{ name: "NS_ERROR_DOM_QUOTA_REACHED" }],
    [{ code: 1014 }],
  ])("recognises %j", (err) => expect(isQuotaError(err)).toBe(true));

  it("ignores other errors", () => {
    expect(isQuotaError(new Error("x"))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });
});

describe("classifyItemRecord", () => {
  const good = { id: "a", userId: "u", v: 1, kind: "observation", status: "pending", seq: 1 };
  it("sorts records into ok, needsUpdate, foreign and corrupt", () => {
    expect(classifyItemRecord(good, "u")).toBe("ok");
    expect(classifyItemRecord({ ...good, v: 2 }, "u")).toBe("needsUpdate");
    expect(classifyItemRecord(good, "other")).toBe("foreign");
    expect(classifyItemRecord({ ...good, status: "x" }, "u")).toBe("corrupt");
    expect(classifyItemRecord(null, "u")).toBe("corrupt");
    expect(classifyItemRecord("text", "u")).toBe("corrupt");
  });
});

describe("persistence and estimate", () => {
  afterEach(() => {
    delete navigator.storage;
    resetPersistenceMemory();
  });

  it("asks for persistence once per user and ignores a refusal", async () => {
    const persist = jest.fn().mockResolvedValue(false);
    Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });
    expect(await requestPersistence("u1")).toBe(false);
    await requestPersistence("u1");
    expect(persist).toHaveBeenCalledTimes(1);
    await requestPersistence("u2");
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it("survives persist() throwing", async () => {
    Object.defineProperty(navigator, "storage", { value: { persist: () => Promise.reject(new Error("no")) }, configurable: true });
    await expect(requestPersistence("u1")).resolves.toBe(false);
  });

  it("reports free space, or null when the browser cannot say", async () => {
    expect(await estimate()).toBeNull();
    Object.defineProperty(navigator, "storage", {
      value: { estimate: async () => ({ usage: 30, quota: 100 }) },
      configurable: true,
    });
    expect(await estimate()).toEqual({ usage: 30, quota: 100, free: 70 });
  });
});

describe("probeStorage", () => {
  it("returns the open store when the scratch write works", async () => {
    const store = { probe: jest.fn().mockResolvedValue(), close: jest.fn() };
    const result = await probeStorage(async () => store, "u");
    expect(result).toEqual({ available: true, store });
  });

  it("reports unavailable when opening fails", async () => {
    expect(await probeStorage(async () => { throw new Error("blocked"); }, "u")).toEqual({
      available: false,
      reason: "unavailable",
    });
  });

  it("reports a newer database and closes the store when the probe write fails", async () => {
    expect(await probeStorage(async () => { throw new OfflineFutureVersionError(); }, "u")).toEqual({
      available: false,
      reason: "future",
    });
    const store = { probe: jest.fn().mockRejectedValue(Object.assign(new Error("full"), { name: "QuotaExceededError" })), close: jest.fn() };
    expect(await probeStorage(async () => store, "u")).toEqual({ available: false, reason: "full" });
    expect(store.close).toHaveBeenCalled();
  });
});
