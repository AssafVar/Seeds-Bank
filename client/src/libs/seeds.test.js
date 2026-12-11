import {
  addDays, becomesText, crossedChipText, describeCrossError, groupBecomes, describeInventoryLoadError, describeKeptLoadError, describeSeedError, groupSeedStrip, inventorySearch, localToday, normalizeFieldErrors,
  notSelfedIds, parentLabel, parseInventoryParams, selfedChipText, shortDate, tagList, validateLotForm,
} from "./seeds";

const http = (status, data) => ({ response: { status, data } });

describe("describeSeedError", () => {
  it("reads a {message, field, code} 400 and 409", () => {
    expect(describeSeedError(http(400, { message: "Pick a date.", field: "pollinatedOn", code: "invalid_input" }))).toMatchObject({
      kind: "validation", field: "pollinatedOn", code: "invalid_input", message: "Pick a date.",
    });
    expect(describeSeedError(http(409, { message: "Seed was recorded.", code: "has_lots" }))).toMatchObject({ kind: "conflict", code: "has_lots", message: "Seed was recorded." });
  });

  it("carries plantIds on already_selfed and not_kept", () => {
    const e = describeSeedError(http(409, { message: "m", code: "already_selfed", plantIds: ["a", "b", 3] }));
    expect(e.plantIds).toEqual(["a", "b"]);
  });

  it.each([["SeedCount"], ["$.seedCount"], ["Request.SeedCount"]])("reads ValidationProblemDetails with the key %s", (key) => {
    const e = describeSeedError(http(400, { title: "One or more validation errors occurred.", errors: { [key]: ["Too big.", "x"] } }));
    expect(e).toMatchObject({ kind: "validation", field: "seedCount", message: "Too big.", code: "invalid_input" });
  });

  it("falls back to the title and reads a plain string", () => {
    expect(describeSeedError(http(400, { title: "Bad request", errors: {} })).message).toBe("Bad request");
    expect(describeSeedError(http(400, "Plain text")).message).toBe("Plain text");
  });

  it("gives generic copy for 429, 403, 404, no response and 500", () => {
    expect(describeSeedError(http(429, "x"))).toMatchObject({ kind: "rate", message: expect.stringContaining("Too many requests") });
    expect(describeSeedError(http(403))).toMatchObject({ kind: "forbidden", message: "You do not have permission to change this project." });
    expect(describeSeedError(http(404))).toMatchObject({ kind: "not-found" });
    expect(describeSeedError(new Error("Network Error"))).toMatchObject({ kind: "network", message: expect.stringContaining("Check your connection") });
    const e = describeSeedError(http(500, { message: "secret tag RA-1", stack: "x" }));
    expect(e.kind).toBe("network");
    expect(e.message).not.toContain("secret");
  });

  it("never returns a raw server object", () => {
    const e = describeSeedError(http(409, { message: "m", code: "c", extra: { deep: true } }));
    expect(Object.values(e).every((v) => typeof v !== "object" || v === null || Array.isArray(v))).toBe(true);
  });
});

describe("normalizeFieldErrors", () => {
  it("maps each known form field and ignores the rest", () => {
    const err = http(400, { errors: { "$.seedCount": ["a"], HarvestedOn: ["b"], "Request.Storage": ["c"], Note: ["d"], PollinatedOn: ["e"], "PlantIds[0]": ["f"], Version: ["g"], Other: ["h"] } });
    expect(normalizeFieldErrors(err)).toEqual({ seedCount: "a", harvestedOn: "b", storage: "c", note: "d", pollinatedOn: "e", plantIds: "f", version: "g" });
  });
  it("maps a {message, field} body and returns nothing for other errors", () => {
    expect(normalizeFieldErrors(http(409, { message: "m", field: "seedCount", code: "below_sown" }))).toEqual({ seedCount: "m" });
    expect(normalizeFieldErrors(http(500))).toEqual({});
  });
});

describe("groupSeedStrip", () => {
  const row = (remaining, label) => ({ remaining, becomes: label ? { label } : null });
  it("sums remaining per label, groups null becomes and flags partial", () => {
    const s = groupSeedStrip([row(10, "RA-S3"), row(5, "RA-S3"), row(7, "BG-S2"), row(4, null)], 4);
    expect(s.totalLeft).toBe(26);
    expect(s.groups).toEqual([{ label: "RA-S3", seeds: 15, lots: 2 }, { label: "BG-S2", seeds: 7, lots: 1 }]);
    expect(s.cannotSow).toEqual({ seeds: 4, lots: 1 });
    expect(s.partial).toBe(false);
    expect(groupSeedStrip([row(1, "A")], 600).partial).toBe(true);
  });
  it("has nothing for an empty list", () => {
    expect(groupSeedStrip([], 0)).toEqual({ totalLeft: 0, groups: [], cannotSow: null, partial: false });
  });
});

describe("validateLotForm", () => {
  const ok = { date: "2026-08-03", pollinatedOn: "2026-05-12", today: "2026-12-09", sown: 0 };
  it("accepts an empty count and a good date", () => {
    expect(validateLotForm({ ...ok, count: "" })).toEqual({ errors: {}, count: null });
    expect(validateLotForm({ ...ok, count: "0" })).toEqual({ errors: {}, count: 0 });
    expect(validateLotForm({ ...ok, count: "100000" }).errors).toEqual({});
  });
  it.each([["-1"], ["1.5"], ["100001"], ["abc"]])("rejects the count %s", (count) => {
    expect(validateLotForm({ ...ok, count }).errors.seedCount).toBe("A seed count is a whole number from 0 to 100,000.");
  });
  it("blocks a count below what was sown, and clearing it", () => {
    expect(validateLotForm({ ...ok, count: "10", sown: 20 }).errors.seedCount).toBe("20 seeds are already sown, so the count cannot be lower.");
    expect(validateLotForm({ ...ok, count: "", sown: 1 }).errors.seedCount).toBe("1 seed is already sown, so the count cannot be lower.");
  });
  it("checks the date", () => {
    expect(validateLotForm({ ...ok, count: "", date: "" }).errors.harvestedOn).toBe("Pick a harvest date that is not in the future.");
    expect(validateLotForm({ ...ok, count: "", date: "2026-12-10" }).errors.harvestedOn).toBe("Pick a harvest date that is not in the future.");
    expect(validateLotForm({ ...ok, count: "", date: "2026-05-11" }).errors.harvestedOn).toBe("The harvest cannot be before the pollination.");
  });
});

describe("selfedChipText", () => {
  it("covers not selfed, no lot, one and many lots and seeds", () => {
    expect(selfedChipText({ selfedCount: 0 })).toBe("Not selfed yet");
    expect(selfedChipText({ selfedCount: 1, lotCount: 0, seedCount: 0 })).toBe("Selfed · seed not recorded yet");
    expect(selfedChipText({ selfedCount: 1, lotCount: 1, seedCount: 1 })).toBe("Selfed · 1 lot · 1 seed");
    expect(selfedChipText({ selfedCount: 2, lotCount: 2, seedCount: 102 })).toBe("Selfed · 2 lots · 102 seeds");
    expect(selfedChipText({ selfedCount: 1, lotCount: 1, seedCount: 0 })).toBe("Selfed · 1 lot · not counted yet");
  });
});

describe("small helpers", () => {
  it("notSelfedIds keeps only never-selfed plants", () => {
    expect(notSelfedIds([{ plantId: "a", selfedCount: 0 }, { plantId: "b", selfedCount: 2 }])).toEqual(["a"]);
  });
  it("tagList caps the names", () => {
    expect(tagList(["A", "B"])).toBe("A, B");
    expect(tagList(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
  });
  it("formats dates without a time zone shift", () => {
    expect(shortDate("2026-12-03")).toBe("3 Dec");
    expect(shortDate("")).toBe("");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(localToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it("labels the parents", () => {
    const m = { tag: "RA-F1-004" };
    expect(parentLabel({ isSelf: true, mother: m })).toBe("RA-F1-004");
    expect(parentLabel({ isSelf: false, mother: m, father: { tag: "BG-F1-002" } })).toBe("RA-F1-004 × BG-F1-002");
    expect(parentLabel({ isSelf: true, mother: { tag: "X", removed: true } })).toBe("X (removed)");
  });
  it("round-trips the Inventory URL and drops bad values", () => {
    const v = parseInventoryParams(new URLSearchParams("status=hasSeed&q=ra&sort=remaining&page=3&plantId=p1"));
    expect(v).toEqual({ status: "hasSeed", q: "ra", sort: "remaining", page: 3, plantId: "p1" });
    expect(inventorySearch(v)).toBe("?status=hasSeed&q=ra&sort=remaining&page=3&plantId=p1");
    expect(parseInventoryParams(new URLSearchParams("status=zzz&sort=x&page=-2"))).toEqual({ status: "all", q: "", sort: "harvest", page: 1, plantId: "" });
    expect(inventorySearch({ status: "all", q: "", sort: "harvest", page: 1, plantId: "" })).toBe("");
  });
  it("describes load errors", () => {
    expect(describeKeptLoadError(http(429)).kind).toBe("rate");
    expect(describeKeptLoadError(new Error("x")).message).toBe("Could not load the kept plants. Check your connection and try again.");
    expect(describeInventoryLoadError(http(403)).message).toBe("You do not have permission to see this project's seed.");
    expect(describeInventoryLoadError(http(400, { message: "m", field: "q", code: "invalid_input" })).message).toBe("That search is too long.");
    expect(describeInventoryLoadError(new Error("x")).kind).toBe("failed");
  });
});

describe("describeSeedError item indexes", () => {
  it.each([
    ["items[2].seedCount", "seedCount", 2],
    ["Items[0].LotId", "lotId", 0],
    ["$.items[14].version", "version", 14],
  ])("reads the field and the row from the key %s", (key, field, index) => {
    const e = describeSeedError(http(400, { title: "x", errors: { [key]: ["Bad."] } }));
    expect(e).toMatchObject({ kind: "validation", field, index, message: "Bad." });
  });

  it("reads the index of the {message, field, code} shape on 409 and 404", () => {
    expect(describeSeedError(http(409, { message: "Changed.", field: "items[3].version", code: "version_conflict" }))).toMatchObject({ kind: "conflict", code: "version_conflict", field: "version", index: 3 });
    expect(describeSeedError(http(404, { message: "Gone.", field: "items[1].lotId", code: "lot_not_found" }))).toMatchObject({ kind: "not-found", index: 1 });
  });

  it("gives a null index when no row is named", () => {
    expect(describeSeedError(http(409, { message: "m", code: "has_lots" })).index).toBeNull();
    expect(describeSeedError(http(400, { message: "Pick a date.", field: "pollinatedOn" })).index).toBeNull();
    expect(describeSeedError(new Error("Network Error")).index).toBeNull();
  });

  it("keeps the first message per field and knows the sowing fields", () => {
    const err = http(400, { errors: { "Items[1].SeedCount": ["a"], "Items[2].SeedCount": ["b"], Season: ["c"], NewLineName: ["d"] } });
    expect(normalizeFieldErrors(err)).toEqual({ seedCount: "a", season: "c", newLineName: "d" });
  });
});

describe("Mark crossed helpers", () => {
  const placement = (over = {}) => ({ lineName: "Roma Amber", startsNewLine: false, kind: "F", generation: 4, label: "F4", ...over });

  it("words the crossing chip", () => {
    expect(crossedChipText({ crossedAsMotherCount: 0 })).toBe("Not crossed yet");
    expect(crossedChipText({ crossedAsMotherCount: 1 })).toBe("Crossed · 1 time");
    expect(crossedChipText({ crossedAsMotherCount: 2 })).toBe("Crossed · 2 times");
  });

  it("words a placement and falls back to kind and generation", () => {
    expect(becomesText(placement())).toBe("F4 in Roma Amber");
    expect(becomesText(placement({ startsNewLine: true, label: "F1" }))).toBe("New line, F1");
    expect(becomesText(placement({ label: "" }))).toBe("F4 in Roma Amber");
    expect(becomesText(null)).toBe("");
  });

  it("groups identical placements, forward before reverse", () => {
    const items = [
      { direction: "reverse", becomes: placement() },
      { direction: "forward", becomes: placement({ startsNewLine: true, label: "F1" }) },
      { direction: "forward", becomes: placement({ startsNewLine: true, label: "F1" }) },
      { direction: "forward", becomes: null },
    ];
    expect(groupBecomes(items)).toEqual([
      expect.objectContaining({ text: "New lines, F1", direction: "forward", count: 2 }),
      expect.objectContaining({ text: "F4 in Roma Amber", direction: "reverse", count: 1 }),
    ]);
  });

  it("collapses new lines that each have their own name (real server shape)", () => {
    const fresh = (name) => ({ lineName: name, startsNewLine: true, kind: "F", generation: 1, label: "F1" });
    const items = ["CC-F1-002 x P-001", "CC-F1-003 x P-001", "CC-F1-004 x P-001"].map((n) => ({ direction: "forward", becomes: fresh(n) }));
    expect(groupBecomes(items)).toEqual([expect.objectContaining({ text: "New lines, F1", count: 3 })]);
    expect(groupBecomes(items.slice(0, 1))).toEqual([expect.objectContaining({ text: "New line, F1", count: 1 })]);
  });

  it("reads the repeated pairs and the total from the message", () => {
    const pair = { motherPlantId: "a", motherTag: "A", fatherPlantId: "b", fatherTag: "B", lastPollinatedOn: "2026-12-03", times: 2 };
    const e = describeCrossError(http(409, { message: "60 crosses were already recorded.", code: "already_crossed", pairs: [pair, { bad: true }] }));
    expect(e.pairs).toEqual([pair]);
    expect(e.total).toBe(60);
    expect(describeCrossError(http(500)).pairs).toEqual([]);
  });
});
