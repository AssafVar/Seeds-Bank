import { formatArea, hasMap, isContainerField, pluralSubFields } from "./fieldFormat";

describe("fieldFormat", () => {
  it("formats areas in m² and hectares", () => {
    expect(formatArea(420)).toBe("420 m²");
    expect(formatArea(4200.4)).toBe("4,200 m²");
    expect(formatArea(10000)).toBe("1.00 ha");
    expect(formatArea(0)).toBe("");
    expect(formatArea(undefined)).toBe("");
  });
  it("pluralises sub-fields", () => {
    expect(pluralSubFields(1)).toBe("1 sub-field");
    expect(pluralSubFields(0)).toBe("0 sub-fields");
  });
  it("tells containers from leaf fields and map fields from canvas fields", () => {
    expect(isContainerField({ parentFieldId: null, plantSpacing: null })).toBe(true);
    expect(isContainerField({ parentFieldId: null, plantSpacing: 0.3 })).toBe(false);
    expect(isContainerField({ parentFieldId: 4, plantSpacing: null })).toBe(false);
    expect(hasMap({ geoVertices: [] })).toBe(true);
    expect(hasMap({ geoVertices: null })).toBe(false);
  });
});
