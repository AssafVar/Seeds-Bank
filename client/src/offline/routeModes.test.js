import { OFFLINE_CAPABLE, getRouteMode, isOfflineCapable } from "./routeModes";

describe("routeModes", () => {
  it("lists exactly two offline-capable routes, each matched as written (end), never as a prefix", () => {
    expect(OFFLINE_CAPABLE).toEqual([
      { path: "/app", end: true },
      { path: "/app/projects/:projectId/score", end: true },
    ]);
    expect(isOfflineCapable("/app")).toBe(true);
    expect(isOfflineCapable("/app/projects/p1/score")).toBe(true);
  });

  it.each([
    "/app/projects",
    "/app/projects/p1",
    "/app/projects/p1/lines",
    "/app/projects/p1/fields",
    "/app/projects/p1/fields/f1",
    "/app/projects/p1/populations/9/select",
    "/app/projects/p1/score/extra",
    "/app/projects/p1/scorekeeping",
    "/app/account",
    "/app/admin",
    "/app/admin/users",
    "/app/fields",
    "/app/news",
    "/signin",
  ])("%s is not offline-capable", (path) => {
    expect(isOfflineCapable(path)).toBe(false);
  });

  it("the offline routes get the offline mode, so the gate lets them mount", () => {
    expect(getRouteMode("/app")).toEqual({ mode: "offline", kind: "generic", explicit: true });
    expect(getRouteMode("/app/projects/p1/score")).toEqual({ mode: "offline", kind: "generic", explicit: true });
  });

  it.each(["/", "/welcome", "/about", "/signin", "/signup"])("%s is static", (path) => {
    expect(getRouteMode(path)).toMatchObject({ mode: "static", explicit: true });
  });

  it.each([
    ["/app/projects/p1/lines", "project"],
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
    expect(getRouteMode("/app/projects")).toEqual({ mode: "network", kind: "generic", explicit: false });
    expect(getRouteMode("/app/account")).toEqual({ mode: "network", kind: "generic", explicit: false });
    expect(getRouteMode("/nowhere")).toEqual({ mode: "network", kind: "generic", explicit: false });
  });
});
