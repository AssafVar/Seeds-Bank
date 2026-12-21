import { linesFromCopies, plantsWithWaitingValue, sessionFromBundle, toScoringPlants, traitsFromCopies } from "./bundleScoring";
import { MAX_SESSION_PLANTS } from "./scoring";

const bundle = (plants, traits = [{ id: 1, name: "Height", type: "number" }]) => ({ projectId: "p1", populationId: 7, savedAt: "2026-12-20T10:00:00Z", data: { plants, traits } });
const plant = (id, traitsList = []) => ({ plantId: id, tag: `T-${id}`, traits: traitsList });

describe("bundle scoring adapter", () => {
  it("adds the population id ScoreSession needs and keeps the rest", () => {
    const out = toScoringPlants(bundle([plant("a")]));
    expect(out).toEqual([{ plantId: "a", tag: "T-a", traits: [], populationId: 7 }]);
  });

  it("feeds a session: trait from the copy, plants with population ids", () => {
    const res = sessionFromBundle({ bundle: bundle([plant("a"), plant("b")]), traitId: 1, onlyMissing: false, projectId: "p1" });
    expect(res.trait.name).toBe("Height");
    expect(res.plants.map((p) => p.plantId)).toEqual(["a", "b"]);
    expect(res.capped).toBe(false);
  });

  it("says so when the copy has no such trait", () => {
    expect(sessionFromBundle({ bundle: bundle([plant("a")]), traitId: 99, onlyMissing: false, projectId: "p1" })).toEqual({ error: "missing-trait" });
  });

  it("'only plants with no value yet' counts the copy's values AND values waiting to send", () => {
    const plants = [plant("a", [{ traitId: 1, value: 3 }]), plant("b"), plant("c"), plant("d", [{ traitId: 2, value: 1 }])];
    const waiting = [
      { kind: "observation", projectId: "p1", plantId: "c", payload: { traitId: 1 } },
      { kind: "observation", projectId: "other", plantId: "d", payload: { traitId: 1 } },
      { kind: "photo", projectId: "p1", plantId: "d", payload: { traitId: 1 } },
    ];
    const res = sessionFromBundle({ bundle: bundle(plants), traitId: 1, onlyMissing: true, waitingItems: waiting, projectId: "p1" });
    expect(res.plants.map((p) => p.plantId)).toEqual(["b", "d"]);
    expect([...plantsWithWaitingValue(waiting, "p1", 1)]).toEqual(["c"]);
  });

  it("caps a session at the session limit and says it was capped", () => {
    const plants = Array.from({ length: MAX_SESSION_PLANTS + 5 }, (_, i) => plant(`p${i}`));
    const res = sessionFromBundle({ bundle: bundle(plants), traitId: 1, onlyMissing: false, projectId: "p1" });
    expect(res.plants).toHaveLength(MAX_SESSION_PLANTS);
    expect(res.capped).toBe(true);
  });

  it("builds pseudo lines (grouped by line name) and a merged trait list from the copies", () => {
    const entries = [
      { populationId: 7, savedAt: "2026-12-18T10:00:00Z", summary: { populationName: "Spring F3", lineName: "Roma", plantCount: 40, traits: [{ id: 1, name: "Old height", displayOrder: 1 }] } },
      { populationId: 8, savedAt: "2026-12-19T10:00:00Z", summary: { populationName: "Autumn F2", lineName: "Roma", plantCount: 10, traits: [{ id: 1, name: "Height", displayOrder: 1 }, { id: 2, name: "Vigour", displayOrder: 2 }] } },
      { populationId: 9, savedAt: "2026-12-19T10:00:00Z", summary: { populationName: "Other", lineName: "Cherry", plantCount: 5, traits: [] } },
    ];
    const lines = linesFromCopies(entries);
    expect(lines.map((l) => [l.name, l.plantCount, l.populations.map((p) => p.id)])).toEqual([["Roma", 50, [7, 8]], ["Cherry", 5, [9]]]);
    expect(lines[0].populations[0]).toMatchObject({ name: "Spring F3", label: "Spring F3", plantCount: 40 });
    expect(traitsFromCopies(entries).map((t) => t.name)).toEqual(["Height", "Vigour"]);
  });

  it("lists the project's populations saved with the copies, prepared or not; the newest copy's list wins", () => {
    const pops = (name) => [
      { id: 7, name: "Spring F3", label: "F3", lineName: "Roma", plantCount: 40 },
      { id: 8, name: name, label: "F2", lineName: "Roma", plantCount: 10 },
    ];
    const entries = [
      { projectId: "p1", populationId: 7, savedAt: "2026-12-18T10:00:00Z", summary: { populationName: "Spring F3", lineName: "Roma", plantCount: 40, populations: pops("Old name") } },
      { projectId: "p1", populationId: 9, savedAt: "2026-12-19T10:00:00Z", summary: { populationName: "Other", lineName: "Cherry", plantCount: 5, populations: pops("Autumn F2") } },
    ];
    const lines = linesFromCopies(entries);
    const all = lines.flatMap((l) => l.populations);
    expect(all.map((p) => p.id).sort()).toEqual([7, 8, 9]);
    expect(all.find((p) => p.id === 8).name).toBe("Autumn F2");
    expect(lines.find((l) => l.name === "Cherry").populations.map((p) => p.id)).toEqual([9]);
  });

  it("a copy saved before the list existed shows just its own population, no crash", () => {
    const lines = linesFromCopies([{ projectId: "p1", populationId: 7, savedAt: "2026-12-18T10:00:00Z", summary: { populationName: "Spring F3", lineName: "Roma", plantCount: 40 } }]);
    expect(lines).toHaveLength(1);
    expect(lines[0].populations.map((p) => p.id)).toEqual([7]);
    expect(linesFromCopies([{ projectId: "p1", populationId: 7, savedAt: "x" }])[0].populations).toHaveLength(1);
  });
});
