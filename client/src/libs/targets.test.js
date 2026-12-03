import {
  buildTargetBody,
  directionChanged,
  draftFromTrait,
  isDirty,
  noTargetsYet,
  parseDecimal,
  savedMessage,
  scaleCutHelp,
  targetErrorInfo,
  targetLine,
  targetStatus,
  targetSummary,
  validateDraft,
  weightShares,
} from "./targets";
import { trait } from "../test-utils/pedigreeFixtures.js";

const target = (over = {}) => ({ weight: 0, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: null, cutBool: null, updatedAt: null, ...over });
const levels = [
  { id: 11, label: "Weak", position: 1 },
  { id: 12, label: "Average", position: 2 },
  { id: 13, label: "Strong", position: 3 },
];
const weightTrait = (t = {}, over = {}) => trait({ id: 1, name: "Fruit weight", unit: "g", target: target(t), ...over });
const scaleTrait = (t = {}, over = {}) => trait({ id: 2, name: "Vigour", type: "scale", unit: null, options: levels, target: target(t), ...over });
const colourTrait = (t = {}, over = {}) =>
  trait({ id: 3, name: "Fruit colour", type: "category", unit: null, direction: null, options: [{ id: 21, label: "Red", position: 1 }, { id: 22, label: "Pink", position: 2 }], target: target(t), ...over });
const yesNo = (t = {}, over = {}) => trait({ id: 4, name: "Cracking", type: "boolean", unit: null, direction: "lower", target: target(t), ...over });
const text = trait({ id: 5, name: "Remark", type: "text", unit: null, direction: null, target: target() });

describe("targetStatus", () => {
  it("counts a weighted trait that has a direction", () => {
    expect(targetStatus(weightTrait({ weight: 4 }))).toMatchObject({ id: "counts", label: "Counts 4 of 5", needsInput: false });
  });
  it("needs a direction when weighted without one, also for 'none'", () => {
    expect(targetStatus(weightTrait({ weight: 2 }, { direction: null })).id).toBe("needs-direction");
    expect(targetStatus(weightTrait({ weight: 2 }, { direction: "none" })).needsInput).toBe(true);
  });
  it("needs a wanted value for a weighted category without one", () => {
    expect(targetStatus(colourTrait({ weight: 3 })).id).toBe("needs-wanted");
    expect(targetStatus(colourTrait({ weight: 3, desiredOptionId: 21 })).id).toBe("counts");
  });
  it("is cuts only at weight 0 with a limit, and not used without one", () => {
    expect(targetStatus(weightTrait({ cutMin: 45 })).id).toBe("cuts");
    expect(targetStatus(weightTrait({ cutMax: 0 })).id).toBe("cuts");
    expect(targetStatus(yesNo({ cutBool: false })).id).toBe("cuts");
    expect(targetStatus(weightTrait()).id).toBe("unused");
    expect(targetStatus(trait({ id: 9 })).id).toBe("unused");
  });
  it("asks a scale with a limit but no direction for a direction", () => {
    expect(targetStatus(scaleTrait({ cutOptionId: 12 }, { direction: null })).id).toBe("needs-direction");
    expect(targetStatus(scaleTrait({ cutOptionId: 12 })).id).toBe("cuts");
  });
  it("is notes only for text", () => {
    expect(targetStatus(text).id).toBe("notes");
  });
});

describe("targetSummary", () => {
  it("says nothing is set", () => {
    expect(targetSummary([weightTrait(), colourTrait()]).headline).toMatch(/^No targets yet\./);
    expect(noTargetsYet([weightTrait(), text])).toBe(true);
  });
  it("counts traits and cuts", () => {
    const list = [weightTrait({ weight: 5, cutMin: 45 }), scaleTrait({ weight: 2 }), yesNo({ cutBool: true })];
    expect(targetSummary(list).headline).toBe("Ranking uses 2 traits and cuts on 2.");
    expect(targetSummary([weightTrait({ weight: 5 })]).headline).toBe("Ranking uses 1 trait.");
  });
  it("describes cut-only projects", () => {
    expect(targetSummary([weightTrait({ cutMin: 1 })]).headline).toBe("No trait counts toward the ranking yet. 1 trait only cuts plants.");
    expect(targetSummary([weightTrait({ cutMin: 1 }), yesNo({ cutBool: true })]).headline).toContain("2 traits only cut plants");
  });
  it("lists traits that need input", () => {
    const s = targetSummary([colourTrait({ weight: 2 }), weightTrait({ weight: 2 }, { direction: null })]);
    expect(s.needs.map((t) => t.name)).toEqual(["Fruit colour", "Fruit weight"]);
    expect(s.needsText).toBe("2 traits need your input to take part:");
    expect(targetSummary([colourTrait({ weight: 2 })]).needsText).toBe("1 trait needs your input to take part:");
  });
  it("handles only text traits", () => {
    expect(targetSummary([text]).headline).toMatch(/^Only text traits so far/);
  });
});

describe("weightShares", () => {
  it("shares the ranking among counting traits and leaves the rest empty", () => {
    const list = [weightTrait({ weight: 3 }), scaleTrait({ weight: 1 }), colourTrait({ weight: 5 }), yesNo({ cutBool: true })];
    expect(weightShares(list)).toEqual({ 1: 75, 2: 25, 3: null, 4: null });
  });
  it("is null everywhere when nothing counts", () => {
    expect(weightShares([weightTrait()])).toEqual({ 1: null });
  });
});

describe("targetLine", () => {
  it("joins weight, direction and limits", () => {
    expect(targetLine(weightTrait({ weight: 4, cutMin: 45 }))).toBe("Higher is better · Cut below 45 g");
    expect(targetLine(weightTrait({ cutMax: 600 }))).toBe("Higher is better · Cut above 600 g");
  });
  it("names levels, wanted values and yes/no limits", () => {
    expect(targetLine(scaleTrait({ weight: 2, cutOptionId: 12 }))).toBe("Higher is better · Cut worse than level 2");
    expect(targetLine(colourTrait({ weight: 1, desiredOptionId: 21, cutOptionId: 21 }))).toBe("Wanted Red · Only Red is kept");
    expect(targetLine(yesNo({ weight: 1, cutBool: false }))).toBe("No is better · Must be No");
  });
  it("is empty for unused and text traits: the chip says it", () => {
    expect(targetLine(weightTrait())).toBe("");
    expect(targetLine(text)).toBe("");
  });
  it("matches the checkbox when the server's cut option differs from the wanted value", () => {
    expect(targetLine(colourTrait({ weight: 1, desiredOptionId: 21, cutOptionId: 22 }))).toBe("Wanted Red · Only Red is kept");
  });
});

describe("drafts and the PUT body", () => {
  it("starts from the saved target", () => {
    expect(draftFromTrait(weightTrait({ weight: 3, cutMin: 45.5 }))).toMatchObject({ direction: "higher", weight: 3, cutMin: "45.5", cutMax: "" });
    expect(draftFromTrait(colourTrait({ desiredOptionId: 21, cutOptionId: 21 }))).toMatchObject({ desiredOptionId: "21", cutNotWanted: true });
    expect(draftFromTrait(weightTrait({}, { direction: null })).direction).toBe("none");
  });
  it("sends only the fields valid for the type, nulls elsewhere", () => {
    const n = weightTrait();
    expect(buildTargetBody(n, { ...draftFromTrait(n), weight: 4, cutMin: "45,5", cutMax: "" })).toEqual({ weight: 4, desiredOptionId: null, cutMin: 45.5, cutMax: null, cutOptionId: null, cutBool: null });
    const s = scaleTrait();
    expect(buildTargetBody(s, { ...draftFromTrait(s), weight: 2, cutOptionId: "12", cutMin: "9" })).toEqual({ weight: 2, desiredOptionId: null, cutMin: null, cutMax: null, cutOptionId: 12, cutBool: null });
    const c = colourTrait();
    expect(buildTargetBody(c, { ...draftFromTrait(c), weight: 1, desiredOptionId: "22", cutNotWanted: true })).toEqual({ weight: 1, desiredOptionId: 22, cutMin: null, cutMax: null, cutOptionId: 22, cutBool: null });
    expect(buildTargetBody(c, { ...draftFromTrait(c), cutNotWanted: true }).cutOptionId).toBeNull();
    const b = yesNo();
    expect(buildTargetBody(b, { ...draftFromTrait(b), cutBool: "false" }).cutBool).toBe(false);
    expect(buildTargetBody(text, {})).toEqual({ weight: 0 });
  });
  it("detects changes, ignoring how a number is written", () => {
    const t = weightTrait({ weight: 3, cutMin: 45 });
    expect(isDirty(t, draftFromTrait(t))).toBe(false);
    expect(isDirty(t, { ...draftFromTrait(t), cutMin: "45.0" })).toBe(false);
    expect(isDirty(t, { ...draftFromTrait(t), cutMin: "46" })).toBe(true);
    expect(isDirty(t, { ...draftFromTrait(t), cutMin: "abc" })).toBe(true);
    expect(isDirty(t, { ...draftFromTrait(t), direction: "lower" })).toBe(true);
    expect(isDirty(t, undefined)).toBe(false);
  });
  it("sees a direction change", () => {
    const t = weightTrait();
    expect(directionChanged(t, { ...draftFromTrait(t), direction: "lower" })).toBe(true);
    expect(directionChanged(t, draftFromTrait(t))).toBe(false);
    expect(directionChanged(colourTrait(), { direction: "higher" })).toBe(false);
  });
});

describe("parseDecimal", () => {
  it("reads empty, numbers and a comma", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("  ")).toBeNull();
    expect(parseDecimal("12,5")).toBe(12.5);
    expect(parseDecimal("-3")).toBe(-3);
    expect(parseDecimal(".5")).toBe(0.5);
  });
  it("rejects text and more than 6 decimals", () => {
    expect(parseDecimal("abc")).toBeNaN();
    expect(parseDecimal("1.1234567")).toBeNaN();
    expect(parseDecimal("1e5")).toBeNaN();
  });
});

describe("validateDraft", () => {
  const t = weightTrait({}, { min: 5, max: 600 });
  it("is quiet for no limits or sensible ones", () => {
    expect(validateDraft(t, draftFromTrait(t))).toEqual({ errors: {}, warnings: {} });
    expect(validateDraft(t, { ...draftFromTrait(t), cutMin: "40" })).toEqual({ errors: {}, warnings: {} });
  });
  it("errors on both fields when the lowest is above the highest", () => {
    const { errors } = validateDraft(t, { ...draftFromTrait(t), cutMin: "80", cutMax: "20" });
    expect(errors.cutMin).toBe("The lowest allowed value cannot be higher than the highest.");
    expect(errors.cutMax).toBe(errors.cutMin);
  });
  it("errors on text and on huge numbers", () => {
    expect(validateDraft(t, { ...draftFromTrait(t), cutMin: "x" }).errors.cutMin).toBe("Enter a number.");
    expect(validateDraft(t, { ...draftFromTrait(t), cutMax: "99999999999999" }).errors.cutMax).toBe("That number is too large.");
  });
  it("only warns outside the trait's own range", () => {
    const { errors, warnings } = validateDraft(t, { ...draftFromTrait(t), cutMax: "900" });
    expect(errors).toEqual({});
    expect(warnings.cutMax).toBe("Fruit weight is recorded between 5 and 600 g. This limit is outside that range.");
  });
  it("has nothing to say for other types", () => {
    const s = scaleTrait();
    expect(validateDraft(s, draftFromTrait(s))).toEqual({ errors: {}, warnings: {} });
  });
});

describe("scaleCutHelp", () => {
  it("explains which end is cut, or asks for a direction first", () => {
    const s = scaleTrait();
    expect(scaleCutHelp(s, { direction: "none", cutOptionId: "" })).toMatch(/^Pick which way is better first/);
    expect(scaleCutHelp(s, { direction: "higher", cutOptionId: "12" })).toBe("Higher is better: plants below level 2 are cut.");
    expect(scaleCutHelp(s, { direction: "lower", cutOptionId: "13" })).toBe("Lower is better: plants above level 3 are cut.");
    expect(scaleCutHelp(s, { direction: "lower", cutOptionId: "" })).toBe("");
  });
});

describe("savedMessage", () => {
  it("adds a warning when the saved trait cannot take part", () => {
    expect(savedMessage(weightTrait({ weight: 3 }))).toBe("Target for “Fruit weight” saved.");
    expect(savedMessage(weightTrait({ weight: 3 }, { direction: "none" }))).toContain("until you pick a direction");
    expect(savedMessage(colourTrait({ weight: 3 }))).toContain("until you pick a wanted value");
  });
});

describe("targetErrorInfo", () => {
  const http = (status, data) => ({ response: { status, data } });
  it("maps cut limit errors to the fields", () => {
    const info = targetErrorInfo(http(400, { message: "x", field: "cutMin", code: "invalid_input" }));
    expect(info.fields).toEqual({ cutMin: expect.any(String), cutMax: expect.any(String) });
    expect(targetErrorInfo(http(400, { message: "x", field: "cutMax", code: "out_of_range" })).fields).toEqual({ cutMax: "That number is too large or too small." });
  });
  it("reads ValidationProblemDetails too", () => {
    const info = targetErrorInfo(http(400, { title: "One or more validation errors occurred.", errors: { Weight: ["Weight must be between 0 and 5."] } }));
    expect(info.message).toBe("Weight must be between 0 and 5.");
  });
  it("asks for a refresh on a missing option or trait", () => {
    expect(targetErrorInfo(http(400, { message: "m", code: "invalid_option" }))).toMatchObject({ refresh: true, message: "That option no longer exists. The list was refreshed." });
    expect(targetErrorInfo(http(404, null))).toMatchObject({ refresh: true, gone: true });
  });
  it("words 403, 429 and network failures", () => {
    expect(targetErrorInfo(http(403, null)).message).toBe("You do not have permission to change traits in this project.");
    expect(targetErrorInfo(http(429, null)).message).toMatch(/^Too many changes at once/);
    expect(targetErrorInfo(new Error("Network Error")).message).toBe("Could not save the target. Check your connection and try again. Your changes are still here.");
    expect(targetErrorInfo(http(500, null), { directionSaved: true }).message).toBe("The direction was saved, but the target was not. Try saving again.");
  });
  it("keeps the server message for other 400s", () => {
    expect(targetErrorInfo(http(400, { message: "Text traits cannot be weighted.", code: "invalid_input", field: "weight" })).message).toBe("Text traits cannot be weighted.");
  });
});
