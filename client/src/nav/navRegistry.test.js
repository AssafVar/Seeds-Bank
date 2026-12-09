import {
  getBottomTabs,
  getMoreItems,
  getProjectSections,
  getRailItems,
  isEntryActive,
  navEntries,
  projectSections,
} from "./navRegistry";

const user = { userId: "u1" };
const admin = { userId: "u2", isAdmin: true };
const ids = (items) => items.map((i) => i.id);

describe("navRegistry", () => {
  it("lists the built rail items in order and hides unbuilt ones", () => {
    expect(ids(getRailItems(user))).toEqual(["home", "projects", "fields", "news", "climate"]);
    const unbuilt = navEntries.filter((e) => !e.built).map((e) => e.id);
    expect(unbuilt).toEqual(expect.arrayContaining(["traits", "observations", "rank", "crosses"]));
    unbuilt.forEach((id) => expect(ids(getRailItems(admin))).not.toContain(id));
  });

  it("gives the phone bottom bar Home, Projects and Fields (More is added by the bar)", () => {
    expect(ids(getBottomTabs(user))).toEqual(["home", "projects", "fields"]);
  });

  it("gates Admin on user.isAdmin on every surface", () => {
    expect(ids(getRailItems(user))).not.toContain("admin");
    expect(ids(getMoreItems(user))).not.toContain("admin");
    expect(ids(getRailItems(null))).not.toContain("admin");
    expect(ids(getRailItems(admin))).toContain("admin");
    expect(ids(getMoreItems(admin))).toEqual(["news", "climate", "account", "admin"]);
    expect(ids(getMoreItems(user))).toEqual(["news", "climate", "account"]);
  });

  it("one injected entry adds a rail item and a bottom tab; an unbuilt one stays hidden", () => {
    const dummy = {
      id: "dummy", label: "Dummy", icon: () => null, to: "/app/dummy", group: "main",
      match: { path: "/app/dummy", end: false }, surfaces: { rail: true, bottom: true, more: false },
      visible: () => true, built: true,
    };
    expect(ids(getRailItems(user, [...navEntries, dummy]))).toContain("dummy");
    expect(ids(getBottomTabs(user, [...navEntries, dummy]))).toContain("dummy");
    expect(ids(getRailItems(user, [...navEntries, { ...dummy, built: false }]))).not.toContain("dummy");
  });

  it("exposes the project sections and filters unbuilt ones", () => {
    expect(getProjectSections().map((s) => s.path)).toEqual(["lines", "fields", "varieties", "traits", "inventory"]);
    expect(getProjectSections().map((s) => s.label)).toEqual(["Lines & populations", "Fields", "Varieties", "Traits", "Inventory"]);
    expect(getProjectSections([...projectSections, { id: "x", label: "X", path: "x", built: false }])).toHaveLength(5);
  });

  it("matches active entries by path", () => {
    const byId = Object.fromEntries(navEntries.map((e) => [e.id, e]));
    expect(isEntryActive(byId.home, "/app")).toBe(true);
    expect(isEntryActive(byId.home, "/app/projects")).toBe(false);
    expect(isEntryActive(byId.projects, "/app/projects/5/fields")).toBe(true);
    expect(isEntryActive(byId.news, "/app/news")).toBe(true);
    expect(isEntryActive(byId.climate, "/app/climate")).toBe(true);
  });
});
