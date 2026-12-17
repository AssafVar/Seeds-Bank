import { newClientId } from "./clientId";

describe("newClientId", () => {
  const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  it("makes a v4 GUID without randomUUID and never repeats", () => {
    const ids = new Set(Array.from({ length: 200 }, newClientId));
    expect(ids.size).toBe(200);
    ids.forEach((id) => expect(id).toMatch(GUID));
  });
  it("uses randomUUID when the browser has it", () => {
    const original = window.crypto;
    Object.defineProperty(window, "crypto", { value: { randomUUID: () => "fixed" }, configurable: true });
    expect(newClientId()).toBe("fixed");
    Object.defineProperty(window, "crypto", { value: original, configurable: true });
  });
});
