import { OFFLINE_CAPABLE, isOfflineCapable } from "./routeModes";

describe("routeModes", () => {
  it("PR 6 has no offline-capable route yet", () => {
    expect(OFFLINE_CAPABLE).toEqual([]);
    expect(isOfflineCapable("/app/projects/p1/score")).toBe(false);
    expect(isOfflineCapable("/app")).toBe(false);
  });
});
