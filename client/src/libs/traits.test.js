import { errorDetails, formatLatest, reorderPlan, traitDetails, traitToUpdateBody } from "./traits";

const t = (over = {}) => ({ id: 1, name: "T", type: "number", unit: null, min: null, max: null, direction: null, displayOrder: 10, archived: false, options: [], ...over });

describe("formatLatest", () => {
  it("formats each type", () => {
    expect(formatLatest(t({ unit: "g" }), { value: 88.5 })).toBe("88.5 g");
    expect(formatLatest(t(), { value: 3 })).toBe("3");
    expect(formatLatest(t({ type: "scale" }), { optionLabel: "Strong", value: null })).toBe("Strong");
    expect(formatLatest(t({ type: "category" }), { optionLabel: "Red", value: null })).toBe("Red");
    expect(formatLatest(t({ type: "boolean" }), { value: true })).toBe("Yes");
    expect(formatLatest(t({ type: "boolean" }), { value: false })).toBe("No");
    expect(formatLatest(t({ type: "text" }), { value: "short" })).toBe("short");
  });

  it("truncates long text and returns nothing without a value", () => {
    const text = formatLatest(t({ type: "text" }), { value: "x".repeat(80) });
    expect(text).toHaveLength(30);
    expect(text.endsWith("…")).toBe(true);
    expect(formatLatest(t(), undefined)).toBe("");
  });
});

describe("traitDetails", () => {
  it("summarises unit, range, levels and options", () => {
    expect(traitDetails(t({ unit: "g", min: 5, max: 600 }))).toBe("Unit g · 5 to 600");
    expect(traitDetails(t())).toBe("No unit");
    expect(traitDetails(t({ type: "scale", options: [{ label: "High", position: 2 }, { label: "Low", position: 1 }] }))).toBe("1 Low to 2 High");
    expect(traitDetails(t({ type: "category", options: [{ label: "Red", position: 1 }, { label: "Pink", position: 2 }] }))).toBe("Red, Pink");
    expect(traitDetails(t({ type: "boolean" }))).toBe("Yes or No");
    expect(traitDetails(t({ type: "text" }))).toBe("Up to 500 characters");
  });
});

describe("errorDetails", () => {
  const fb = "fallback";
  it("reads the {message, field, code} shape", () => {
    const err = { response: { status: 409, data: { message: "Taken", field: "name", code: "name_taken" } } };
    expect(errorDetails(err, fb)).toEqual({ status: 409, message: "Taken", field: "name", code: "name_taken" });
  });

  it("reads ValidationProblemDetails and lower-cases the field", () => {
    const err = { response: { status: 400, data: { title: "One or more", errors: { "Options[1].Label": ["Too long"] } } } };
    expect(errorDetails(err, fb)).toEqual({ status: 400, message: "Too long", field: "options", code: "invalid_input" });
  });

  it("falls back without a body, and accepts a plain string", () => {
    expect(errorDetails(new Error("x"), fb)).toEqual({ status: null, message: fb, field: null, code: null });
    expect(errorDetails({ response: { status: 400, data: "Bad" } }, fb).message).toBe("Bad");
  });
});

describe("reorderPlan and traitToUpdateBody", () => {
  it("swaps the orders of neighbours and does nothing at the ends", () => {
    const list = [t({ id: 1, displayOrder: 10 }), t({ id: 2, displayOrder: 20 })];
    expect(reorderPlan(list, 2, -1).map((c) => [c.trait.id, c.displayOrder])).toEqual([[2, 10], [1, 20]]);
    expect(reorderPlan(list, 1, -1)).toEqual([]);
    expect(reorderPlan(list, 2, 1)).toEqual([]);
  });

  it("resends everything a full replace would clear", () => {
    expect(traitToUpdateBody(t({ unit: "g", min: 1, max: 2, direction: "higher" }), { archived: true })).toEqual({
      name: "T", unit: "g", min: 1, max: 2, direction: "higher", displayOrder: 10, archived: true,
    });
  });
});
