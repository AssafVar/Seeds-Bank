import { trait, observation } from "../test-utils/pedigreeFixtures";
import {
  bodyFromObservation,
  createItem,
  draftFromObservation,
  formatObservationValue,
  formatObservedOn,
  itemFromObservation,
  localToday,
  newDraft,
  observationFailure,
  parseNumber,
  updateBody,
  validateDraft,
  valueHint,
} from "./observations";

const scale = trait({
  id: 2,
  type: "scale",
  name: "Vigour",
  unit: null,
  options: [
    { id: 12, label: "Average", position: 2 },
    { id: 11, label: "Weak", position: 1 },
  ],
});

describe("dates", () => {
  it("uses the local calendar day, not UTC", () => {
    expect(localToday(new Date(2026, 11, 1, 23, 59))).toBe("2026-12-01");
    expect(localToday(new Date(2026, 0, 5, 0, 1))).toBe("2026-01-05");
  });

  it("formats today, this year and other years", () => {
    expect(formatObservedOn("2026-12-01", "2026-12-01")).toBe("Today");
    expect(formatObservedOn("2026-09-05", "2026-12-01")).toBe("5 Sep");
    expect(formatObservedOn("2025-09-05", "2026-12-01")).toBe("5 Sep 2025");
    expect(formatObservedOn(null)).toBe("");
  });
});

describe("formatObservationValue", () => {
  it("formats each type in full", () => {
    expect(formatObservationValue(trait(), { value: 88 })).toBe("88 g");
    expect(formatObservationValue(scale, { optionId: 12, optionLabel: "Average" })).toBe("2 Average");
    expect(formatObservationValue(trait({ type: "category" }), { optionLabel: "Red" })).toBe("Red");
    expect(formatObservationValue(trait({ type: "boolean" }), { value: false })).toBe("No");
    const long = "x".repeat(80);
    expect(formatObservationValue(trait({ type: "text" }), { value: long })).toBe(long);
  });
});

describe("parseNumber", () => {
  it.each([["12", 12], ["12.5", 12.5], ["12,5", 12.5], [" -3 ", -3], [".5", 0.5]])("accepts %s", (text, n) => {
    expect(parseNumber(text)).toBe(n);
  });
  it.each(["", "abc", "1e5", "1.2.3", "--1", "5 g"])("rejects %s", (text) => {
    expect(parseNumber(text)).toBeNull();
  });
});

describe("validateDraft", () => {
  const draft = (over) => ({ ...newDraft(trait({ min: 5, max: 600 }), "2026-12-01"), ...over });
  it("checks the number range and the date", () => {
    const t = trait({ min: 5, max: 600 });
    expect(validateDraft(t, draft({ value: "50" }), "2026-12-01")).toEqual({});
    expect(validateDraft(t, draft({ value: "4" }), "2026-12-01").value).toBe("Fruit weight must be between 5 and 600 g.");
    expect(validateDraft(t, draft({ value: "50", date: "2026-12-02" }), "2026-12-01").date).toBe("The date cannot be in the future.");
    expect(validateDraft(t, draft({ value: "50", date: "" }), "2026-12-01").date).toBe("Pick a date.");
    expect(validateDraft(t, draft({ value: "50", note: "n".repeat(501) }), "2026-12-01").note).toMatch(/500/);
  });

  it("words one-sided ranges", () => {
    expect(validateDraft(trait({ min: 5, max: null }), draft({ value: "1" })).value).toBe("Fruit weight must be at least 5 g.");
    expect(validateDraft(trait({ min: null, max: 9 }), draft({ value: "10" })).value).toBe("Fruit weight must be at most 9 g.");
  });

  it("asks for a pick or text on the other types", () => {
    expect(validateDraft(scale, newDraft(scale, "2026-12-01")).value).toBe("Pick a level.");
    expect(validateDraft(trait({ type: "category" }), newDraft(trait({ type: "category" }), "2026-12-01")).value).toBe("Pick an option.");
    expect(validateDraft(trait({ type: "boolean" }), newDraft(trait({ type: "boolean" }), "2026-12-01")).value).toBe("Choose Yes or No.");
    expect(validateDraft(trait({ type: "text" }), { ...newDraft(trait({ type: "text" }), "2026-12-01"), value: " " }).value).toBe("Write a few words.");
  });
});

describe("request bodies", () => {
  it("builds a create item with a real number and source typed", () => {
    expect(createItem(trait(), { ...newDraft(trait(), "2026-12-01"), value: "12,5", note: " hi " })).toEqual({
      traitId: 1,
      value: 12.5,
      observedOn: "2026-12-01",
      note: "hi",
      source: "typed",
    });
  });

  it("sends option ids for scale and booleans as booleans", () => {
    expect(createItem(scale, { ...newDraft(scale, "2026-12-01"), value: "11" })).toMatchObject({ optionId: 11 });
    const yn = trait({ id: 4, type: "boolean" });
    expect(createItem(yn, { ...newDraft(yn, "2026-12-01"), value: "yes" }).value).toBe(true);
  });

  it("clears the note on update when it is empty", () => {
    expect(updateBody(trait(), { ...newDraft(trait(), "2026-12-01"), value: "3", note: "" })).toEqual({ value: 3, observedOn: "2026-12-01", note: null });
  });

  it("rebuilds drafts and requests from an observation", () => {
    const obs = observation({ value: 88, note: "n" });
    expect(draftFromObservation(trait(), obs)).toMatchObject({ editId: 1, value: "88", note: "n", showNote: true, date: "2026-09-01" });
    expect(draftFromObservation(scale, observation({ traitId: 2, value: null, optionId: 11 })).value).toBe("11");
    expect(itemFromObservation(obs)).toEqual({ traitId: 1, value: 88, observedOn: "2026-09-01", note: "n", source: "typed" });
    expect(bodyFromObservation(observation({ value: null, optionId: 11 }))).toEqual({ optionId: 11, observedOn: "2026-09-01", note: null });
  });

  it("hints the range and direction", () => {
    expect(valueHint(trait({ min: 5, max: 600 }))).toBe("5–600 g · Higher is better");
    expect(valueHint(trait({ type: "text" }))).toBe("Up to 500 characters");
  });
});

describe("observationFailure", () => {
  const http = (status, data) => ({ response: { status, data } });
  it("treats no response and 5xx as a retryable network failure", () => {
    expect(observationFailure(new Error("x"))).toMatchObject({ retry: true });
    expect(observationFailure(http(503, ""))).toMatchObject({ retry: true });
  });
  it("a 401 asks for a new sign-in, a 403 says it is another account's; neither is retried and nothing was saved", () => {
    expect(observationFailure(http(401, ""))).toMatchObject({ signIn: true, retry: false, gone: false, general: "Sign in to save this value. Nothing was changed." });
    expect(observationFailure(http(403, ""))).toMatchObject({ signIn: true, retry: false, gone: false });
    expect(observationFailure(http(403, "")).general).toMatch(/another account/);
    expect(observationFailure(http(400, { message: "m" })).signIn).toBeUndefined();
  });
  it("treats a body-less 404 as gone", () => {
    expect(observationFailure(http(404, ""))).toMatchObject({ gone: true, retry: false });
  });
  it("maps item fields to inputs", () => {
    expect(observationFailure(http(400, { message: "m", field: "items[3].observedOn", code: "future_date" })).fields).toEqual({ date: "m" });
    expect(observationFailure(http(400, { message: "m", field: "value", code: "invalid_input" })).fields).toEqual({ value: "m" });
    expect(observationFailure(http(400, { message: "m", field: "items[0].optionId", code: "invalid_option" })).fields).toEqual({ value: "m" });
  });
  it("flags an archived trait", () => {
    expect(observationFailure(http(409, { message: "m", field: "items[0].traitId", code: "trait_archived" }))).toMatchObject({ archived: true, general: "m" });
  });
  it("falls back to the given text", () => {
    expect(observationFailure(http(400, {}), "Nope.").general).toBe("Nope.");
  });
});
