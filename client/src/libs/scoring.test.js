import { latestFor, scopeParams, sessionCounts, withoutValue } from "./scoring";

const plants = [
  { plantId: "a", traits: [{ traitId: 1 }] },
  { plantId: "b", traits: [] },
  { plantId: "c" },
];

describe("scoring helpers", () => {
  it("finds the latest value and the plants without one", () => {
    expect(latestFor(plants[0], 1)).toEqual({ traitId: 1 });
    expect(latestFor(plants[2], 1)).toBeNull();
    expect(withoutValue(plants, 1).map((p) => p.plantId)).toEqual(["b", "c"]);
  });

  it("maps a scope to request filters", () => {
    expect(scopeParams({ kind: "all" })).toEqual({});
    expect(scopeParams({ kind: "line", id: 4 })).toEqual({ lineId: 4 });
    expect(scopeParams({ kind: "population", id: 9 })).toEqual({ populationId: 9 });
  });

  it("counts scored plants, saved observations and skipped plants", () => {
    const created = [{ plantId: "a", id: 1 }, { plantId: "a", id: 2 }];
    const counts = sessionCounts(plants, created, ["a", "b"]);
    expect(counts).toMatchObject({ total: 3, scored: 1, saved: 2, skipped: 1 });
    expect(counts.stillSkipped.map((p) => p.plantId)).toEqual(["b"]);
  });
});
