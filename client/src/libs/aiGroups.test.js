import { findGroup, groupTitle, missingLine, parseGroupView, plantState, toggleTrait } from "./aiGroups";

const traits = [{ id: 4, name: "Fruit colour", type: "category" }, { id: 5, name: "Ribbed", type: "boolean" }, { id: 6, name: "Leaf damage", type: "scale" }];
const view = (s) => parseGroupView(new URLSearchParams(s));

describe("aiGroups", () => {
  it("reads the view from the URL and ignores anything that is not a trait list or a group key", () => {
    expect(view("traits=4,5&group=4:12,5:1&view=table")).toEqual({ traitIds: [4, 5], group: "4:12,5:1", view: "table" });
    expect(view("")).toEqual({ traitIds: null, group: null, view: "cards" });
    expect(view("traits=4,x&group=javascript:1&view=wall")).toEqual({ traitIds: null, group: null, view: "cards" });
    expect(view("traits=1,2,3,4,5,6,7").traitIds).toBeNull();
    expect(view("traits=4,4").traitIds).toEqual([4]);
    expect(view("group=unsure").group).toBe("unsure");
  });

  it("switches a trait in the project's order, and refuses the last one and a seventh", () => {
    expect(toggleTrait(traits, [6], 4)).toEqual({ ids: [4, 6] });
    expect(toggleTrait(traits, [4, 6], 4)).toEqual({ ids: [6] });
    expect(toggleTrait(traits, [4], 4)).toEqual({ refused: "last" });
    expect(toggleTrait(traits, [1, 2, 3, 7, 8, 9], 4)).toEqual({ refused: "max" });
  });

  it("names a group by its values, with the trait's name where the value alone says nothing", () => {
    expect(groupTitle({ key: "k", values: [{ traitId: 4, label: "Purple" }, { traitId: 5, label: "Yes" }, { traitId: 6, label: "3" }] }, traits)).toBe("Purple · Ribbed: Yes · Leaf damage: 3");
    expect(groupTitle({ key: "unsure" }, traits)).toBe("Unsure");
    expect(groupTitle({ key: "other", isOther: true, values: [] }, traits)).toBe("Other small groups");
    expect(missingLine({ missingByTrait: [{ traitId: 4, plantCount: 3 }, { traitId: 5, plantCount: 0 }] }, traits)).toBe("Fruit colour (3)");
  });

  it("finds a group by its key, and the unsure one", () => {
    const data = { groups: [{ key: "4:1" }], unsure: { plantCount: 2 } };
    expect(findGroup(data, "4:1").key).toBe("4:1");
    expect(findGroup(data, "unsure")).toEqual({ plantCount: 2, key: "unsure" });
    expect(findGroup(data, "4:9")).toBeNull();
  });

  it("calls a plant confirmed only when every value it has is", () => {
    expect(plantState({ values: [{ value: 1, confirmed: true }, { value: null, confirmed: false }] })).toBe("confirmed");
    expect(plantState({ values: [{ value: 1, confirmed: true }, { value: 0, confirmed: false }] })).toBe("ai");
    expect(plantState({ values: [{ value: null }] })).toBeNull();
  });
});
