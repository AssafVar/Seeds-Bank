import { allFieldsBoardRows, attentionLine, fieldPagePath, formatHours, projectBoardRows, topFieldRow } from "./fieldBoard.js";

const sub = (id, extra = {}) => ({ id, name: `S${id}`, projectId: "p 1", status: "growing", attention: [], subFields: [], ...extra });

describe("fieldPagePath", () => {
  it("encodes ids and adds the tab and a sub-field only when it is not the top field", () => {
    expect(fieldPagePath("p 1", 4)).toBe("/app/projects/p%201/fields/4");
    expect(fieldPagePath("p", 4, { fieldId: 4, tab: "data" })).toBe("/app/projects/p/fields/4?tab=data");
    expect(fieldPagePath("p", 4, { fieldId: 9, tab: "journal" })).toBe("/app/projects/p/fields/4?tab=journal&sub=9");
  });
});

describe("topFieldRow", () => {
  it("rolls a container up from its sub-fields: first sowing, last harvest, status and overdue", () => {
    const row = topFieldRow({
      id: 1, name: "North", projectId: "p 1", isContainer: true,
      subFields: [
        sub(2, { sowingDate: "2026-04-01T00:00:00", harvestDate: "2026-07-01T00:00:00" }),
        sub(3, { status: "planning", sowingDate: "2026-03-01T00:00:00", harvestDate: "2026-09-01T00:00:00", attention: ["harvest-overdue"] }),
        sub(4, { status: "planning" }),
      ],
    });
    expect(row).toMatchObject({
      id: "f-1", label: "North", status: "growing", sub: "Growing · 3 sub-fields",
      sowing: "2026-03-01T00:00:00", harvest: "2026-09-01T00:00:00", overdue: true, to: "/app/projects/p%201/fields/1",
    });
  });

  it("marks an empty container and uses a planted field's own data", () => {
    expect(topFieldRow({ id: 1, name: "N", projectId: "p", isContainer: true, subFields: [] })).toMatchObject({
      sub: "No sub-fields yet", status: "planning", sowing: null, harvest: null, overdue: false,
    });
    expect(topFieldRow({ id: 5, name: "G", projectId: "p", isContainer: false, status: "sown", variety: "Roma", sowingDate: "2026-05-01", attention: [] })).toMatchObject({
      sub: "Sown · Roma", status: "sown", sowing: "2026-05-01", overdue: false,
    });
  });
});

describe("board rows", () => {
  it("lists a project's fields with their sub-fields indented and linked to Season & data", () => {
    const rows = projectBoardRows([{ id: 1, name: "North", projectId: "p", isContainer: true, subFields: [sub(2)] }]);
    expect(rows.map((r) => [r.id, r.indent, r.to])).toEqual([
      ["f-1", false, "/app/projects/p/fields/1"],
      ["f-2", true, "/app/projects/p/fields/1?tab=data&sub=2"],
    ]);
  });

  it("starts a heading at each project when listing every project", () => {
    const rows = allFieldsBoardRows([
      { id: 1, name: "A", projectId: "p1", projectName: "Basil", status: "growing", attention: [] },
      { id: 2, name: "B", projectId: "p2", projectName: "Tomato", status: "growing", attention: [] },
      { id: 3, name: "C", projectId: "p2", projectName: "Tomato", status: "growing", attention: [] },
    ]);
    expect(rows.map((r) => [r.label, Boolean(r.headingOnly), Boolean(r.indent)])).toEqual([
      ["Basil", true, false],
      ["A", false, true],
      ["Tomato", true, false],
      ["B", false, true],
      ["C", false, true],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });
});

describe("formatHours", () => {
  it("drops trailing zeros and rejects non-numbers", () => {
    expect(formatHours(2)).toBe("2 h");
    expect(formatHours(1.5)).toBe("1.5 h");
    expect(formatHours(0.3333)).toBe("0.33 h");
    expect(formatHours("x")).toBe("");
  });
});

describe("attentionLine", () => {
  it("joins a field's sentences and merges a missing sowing date and variety into one", () => {
    expect(attentionLine(["harvest-soon"], "N2-A")).toBe("N2-A is due for harvest within 14 days");
    expect(attentionLine(["harvest-overdue", "no-sowing-date", "no-variety"], "GH 1")).toBe("GH 1 is past its harvest date. GH 1 has no sowing date or variety");
    expect(attentionLine(["no-variety", "unknown-code"], "B")).toBe("B has no variety assigned");
  });
});
