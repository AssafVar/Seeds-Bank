import { OFFLINE_CAPABLE, getRouteMode, isOfflineCapable } from "./routeModes";

describe("routeModes", () => {
  it("PR 6 has no offline-capable route yet", () => {
    expect(OFFLINE_CAPABLE).toEqual([]);
    expect(isOfflineCapable("/app/projects/p1/score")).toBe(false);
    expect(isOfflineCapable("/app")).toBe(false);
  });

  it.each(["/", "/welcome", "/about", "/signin", "/signup"])("%s is static", (path) => {
    expect(getRouteMode(path)).toMatchObject({ mode: "static", explicit: true });
  });

  it.each([
    ["/app/projects/p1/lines", "project"],
    ["/app/projects/p1/score", "project"],
    ["/app/projects/p1/fields/f1", "project"],
    ["/app/projects/p1/populations/9/select", "project"],
    ["/app/admin", "admin"],
    ["/app/admin/users", "admin"],
    ["/app/news", "news"],
    ["/news", "news"],
    ["/app/climate", "climate"],
    ["/climate", "climate"],
  ])("%s needs the network (%s)", (path, kind) => {
    expect(getRouteMode(path)).toEqual({ mode: "network", kind, explicit: true });
  });

  it("defaults to network for anything not listed", () => {
    expect(getRouteMode("/app")).toEqual({ mode: "network", kind: "generic", explicit: false });
    expect(getRouteMode("/app/projects")).toEqual({ mode: "network", kind: "generic", explicit: false });
    expect(getRouteMode("/app/account")).toEqual({ mode: "network", kind: "generic", explicit: false });
    expect(getRouteMode("/nowhere")).toEqual({ mode: "network", kind: "generic", explicit: false });
  });
});
