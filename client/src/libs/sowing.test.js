import {
  SOW_MAX, buildPlan, countTextError, defaultQty, groupByBecomes, harvestKey, lineOptions, nextSeasonAndYear, parentsText, planHarvestSave, preselect, previewKey,
  savedToast, sowToast, sowableRows, validateSowing,
} from "./sowing";

const lotRow = (n, over = {}) => ({ pollinationId: n, lotId: n, version: 2, pollinatedOn: "2026-05-12", mother: { tag: `RA-00${n}`, plantId: `m${n}` }, isSelf: true, remaining: 100, becomes: { label: "RA-S2" }, ...over });
const pollRow = (n, over = {}) => lotRow(n, { lotId: null, version: null, ...over });

describe("nextSeasonAndYear", () => {
  it.each([
    [new Date(2027, 11, 5), "Spring", 2028],
    [new Date(2027, 0, 5), "Spring", 2027],
    [new Date(2027, 1, 20), "Spring", 2027],
    [new Date(2027, 2, 1), "Summer", 2027],
    [new Date(2027, 5, 1), "Autumn", 2027],
    [new Date(2027, 8, 1), "Winter", 2027],
  ])("%s -> %s %i", (now, season, year) => {
    expect(nextSeasonAndYear(now)).toEqual({ season, year });
  });
});

describe("harvest day planning", () => {
  it("checks the count text", () => {
    expect(countTextError("")).toBeNull();
    expect(countTextError("0")).toBeNull();
    expect(countTextError("100000")).toBeNull();
    expect(countTextError("100001")).not.toBeNull();
    expect(countTextError("1.5")).not.toBeNull();
    expect(countTextError("-1")).not.toBeNull();
    expect(countTextError("1234567")).not.toBeNull();
  });

  it("builds one item list from lots and pollinations, skipping empty and removed rows", () => {
    const rows = [lotRow(1), lotRow(2), pollRow(3), lotRow(4)];
    const plan = planHarvestSave({ rows, entries: { l1: "10", l2: "", p3: " 5 ", l4: "9" }, harvestDate: "2026-08-01", today: "2026-12-01", skip: { l4: true } });
    expect(plan.errors).toEqual({});
    expect(plan.items).toEqual([{ lotId: 1, seedCount: 10, version: 2 }, { pollinationId: 3, seedCount: 5, harvestedOn: "2026-08-01" }]);
    expect(plan.sentKeys).toEqual(["l1", "p3"]);
    expect(plan.total).toBe(15);
    expect(harvestKey(rows[2])).toBe("p3");
  });

  it("flags a bad number and a harvest before the pollination", () => {
    const plan = planHarvestSave({ rows: [lotRow(1), pollRow(3)], entries: { l1: "x", p3: "4" }, harvestDate: "2026-05-01", today: "2026-12-01" });
    expect(plan.errors.l1).toBe("A seed count is a whole number from 0 to 100,000.");
    expect(plan.errors.p3).toBe("The harvest cannot be before the pollination.");
  });

  it("words the toast in singular and plural", () => {
    expect(savedToast(12, 3480)).toBe("Saved 12 counts: 3,480 seeds.");
    expect(savedToast(1, 120)).toBe("Saved 1 count: 120 seeds.");
  });
});

describe("sowing plan", () => {
  it("starts at all that is left, capped by the total", () => {
    expect(defaultQty(240, 0)).toBe(240);
    expect(defaultQty(2400, 0)).toBe(SOW_MAX);
    expect(defaultQty(500, 800)).toBe(200);
    expect(defaultQty(500, 1000)).toBe(1);
  });

  it("keeps only sowable rows and groups them by what they become", () => {
    const rows = [lotRow(1), lotRow(2, { remaining: 0 }), lotRow(3, { becomes: null }), pollRow(4), lotRow(5, { becomes: { label: "BG-S1" } })];
    expect(sowableRows(rows).map((r) => r.lotId)).toEqual([1, 5]);
    expect(groupByBecomes(sowableRows(rows)).map((g) => [g.label, g.seeds])).toEqual([["RA-S2", 100], ["BG-S1", 100]]);
  });

  it("preselects rows at their full count while 1,000 allows", () => {
    expect(preselect([lotRow(1, { remaining: 700 }), lotRow(2, { remaining: 700 }), lotRow(3)])).toEqual({ 1: "700", 2: "300" });
  });

  it("validates quantities, totals, year and date", () => {
    const base = { season: "Autumn", year: "2027", sownOn: "2026-12-01", today: "2026-12-09" };
    expect(validateSowing({ ...base, picked: [] }).problems).toContain("Pick at least one lot.");
    const bad = validateSowing({ ...base, picked: [{ row: lotRow(1), text: "101" }] });
    expect(bad.lotErrors[1]).toBe("Sow 1 to 100 seeds from this lot.");
    expect(validateSowing({ ...base, picked: [{ row: lotRow(1), text: "0" }] }).ok).toBe(false);
    expect(validateSowing({ ...base, picked: [{ row: lotRow(1, { remaining: 900 }), text: "900" }, { row: lotRow(2, { remaining: 900 }), text: "340" }] }).problems).toContain("A sowing makes at most 1,000 seedlings. Lower the numbers by 240.");
    expect(validateSowing({ ...base, year: "1800", picked: [{ row: lotRow(1), text: "5" }] }).problems).toContain("Year must be between 1900 and 2100.");
    expect(validateSowing({ ...base, sownOn: "2027-01-01", picked: [{ row: lotRow(1), text: "5" }] }).problems).toContain("Pick a sowing date that is not in the future.");
    expect(validateSowing({ ...base, picked: [{ row: lotRow(1), text: "5" }] }).ok).toBe(true);
    expect(validateSowing({ ...base, picked: Array.from({ length: 51 }, (_, i) => ({ row: lotRow(i + 1), text: "1" })) }).problems).toContain("A sowing takes at most 50 lots.");
  });

  it("builds the body and leaves the line name out of the preview key", () => {
    const args = { picked: [{ row: lotRow(1), text: "50" }], season: "Spring", year: "2028", sownOn: "2026-12-01", fieldId: "7", startNewLine: true, newLineName: " Early " };
    const plan = buildPlan(args);
    expect(plan).toEqual({ items: [{ lotId: 1, quantity: 50 }], sownOn: "2026-12-01", season: "Spring", year: 2028, fieldId: 7, startNewLine: true, newLineName: "Early" });
    expect(previewKey(plan)).not.toBe(previewKey(buildPlan({ ...args, newLineName: "" })));
    expect(previewKey(plan)).toBe(previewKey(buildPlan(args)));
    expect(buildPlan({ ...args, fieldId: "", newLineName: "" })).not.toHaveProperty("fieldId");
  });
});

describe("line options and copy", () => {
  const item = (m, f = m) => ({ mother: { plantId: m }, father: { plantId: f } });
  it("classifies the preview", () => {
    expect(lineOptions({ groups: [{ startsNewLine: true }], items: [item("a")] }).kind).toBe("founder-one");
    expect(lineOptions({ groups: [{ startsNewLine: true }, { startsNewLine: true }], items: [item("a"), item("b")] }).kind).toBe("founder-many");
    expect(lineOptions({ groups: [{ lineName: "RA" }], items: [item("a"), item("a")] })).toEqual({ kind: "pair", lineName: "RA" });
    expect(lineOptions({ groups: [{ lineName: "RA" }], items: [item("a"), item("b")] }).kind).toBe("many");
    expect(lineOptions({ groups: [{ lineName: "RA" }], items: [item("a", "b"), item("a", "c")] }).kind).toBe("many");
  });

  it("words the sowing toast for one group, several, and a replay", () => {
    const pop = (label, first, last) => ({ label, firstTag: first, lastTag: last });
    expect(sowToast({ total: 240, populations: [pop("RA-S1", "RA-S1-001", "RA-S1-240")] })).toBe("Sowed 240 seeds into RA-S1, tags RA-S1-001 to RA-S1-240.");
    expect(sowToast({ total: 620, populations: [pop("RA-S1"), pop("RA-S2")] })).toBe("Sowed 620 seeds into RA-S1 and RA-S2.");
    expect(sowToast({ total: 1, replayed: true, populations: [] })).toBe("Already sown. Nothing was added twice.");
  });

  it("lists parents and truncates", () => {
    const items = ["a", "b", "c", "d"].map((t) => ({ mother: { tag: t, plantId: t }, father: { tag: t, plantId: t } }));
    expect(parentsText(items)).toBe("a, b and 2 more");
  });
});
