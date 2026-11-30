import {
  attentionText,
  barSpan,
  daysBetween,
  formatLogDate,
  formatShortDate,
  monthTicks,
  nextEvent,
  nextEventText,
  parseDateOnly,
  rollupStatus,
  seasonProgress,
  seasonRange,
  todayInputValue,
  todayOffset,
} from "./season";

const TODAY = new Date(2026, 5, 14); // 14 Jun 2026

describe("parseDateOnly", () => {
  it("reads a date as a local calendar day, not UTC midnight", () => {
    const d = parseDateOnly("2026-07-20");
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 6, 20]);
    expect([d.getHours(), d.getMinutes()]).toEqual([0, 0]);
  });
  it("accepts a timestamp prefix and rejects junk and impossible dates", () => {
    expect(parseDateOnly("2026-07-20T10:00:00")).not.toBeNull();
    expect(parseDateOnly("2026-02-31")).toBeNull();
    expect(parseDateOnly("soon")).toBeNull();
    expect(parseDateOnly(null)).toBeNull();
    expect(parseDateOnly(undefined)).toBeNull();
  });
  it("counts days across a daylight saving change", () => {
    expect(daysBetween(new Date(2026, 2, 28), new Date(2026, 2, 30))).toBe(2);
    expect(daysBetween(new Date(2026, 9, 24), new Date(2026, 9, 26))).toBe(2);
  });
});

describe("formatShortDate", () => {
  it("prints day and month", () => {
    expect(formatShortDate("2026-07-20")).toBe("20 Jul");
    expect(formatShortDate("")).toBe("");
  });
});

describe("seasonRange", () => {
  it("pads to whole months around the dates and today", () => {
    const r = seasonRange([{ sowing: "2026-03-10", harvest: "2026-07-20" }], TODAY);
    expect(r.start).toEqual(new Date(2026, 2, 1));
    expect(r.end).toEqual(new Date(2026, 7, 1));
    expect(r.totalDays).toBe(daysBetween(r.start, r.end));
  });
  it("keeps a minimum span when there are no dates", () => {
    const r = seasonRange([], TODAY);
    expect(r.totalDays).toBeGreaterThanOrEqual(90);
    expect(r.start).toEqual(new Date(2026, 5, 1));
  });
  it("includes today when every date is in the past", () => {
    const r = seasonRange([{ sowing: "2025-03-01", harvest: "2025-04-01" }], TODAY);
    expect(r.end > TODAY).toBe(true);
  });
  it("makes one tick per month", () => {
    const r = seasonRange([{ sowing: "2026-03-10", harvest: "2026-07-20" }], TODAY);
    const ticks = monthTicks(r);
    expect(ticks.map((t) => t.label)).toEqual(["Mar", "Apr", "May", "Jun", "Jul"]);
    expect(ticks[0].left).toBe(0);
  });
});

describe("todayOffset and barSpan", () => {
  const r = seasonRange([{ sowing: "2026-03-10", harvest: "2026-07-20" }], TODAY);
  it("places today and clamps outside the window", () => {
    const o = todayOffset(r, TODAY);
    expect(o).toBeGreaterThan(0);
    expect(o).toBeLessThan(100);
    expect(todayOffset(r, new Date(2030, 0, 1))).toBe(100);
    expect(todayOffset(r, new Date(2020, 0, 1))).toBe(0);
  });
  it("draws a bar between sowing and harvest", () => {
    const b = barSpan({ sowing: "2026-03-10", harvest: "2026-07-20" }, r, TODAY);
    expect(b.left).toBeGreaterThan(0);
    expect(b.left + b.width).toBeLessThanOrEqual(100);
    expect(b.openEnded).toBe(false);
  });
  it("runs a bar with no harvest date up to today", () => {
    const b = barSpan({ sowing: "2026-03-10", harvest: "" }, r, TODAY);
    expect(b.openEnded).toBe(true);
    expect(b.left + b.width).toBeCloseTo(todayOffset(r, TODAY), 5);
  });
  it("returns null with no dates and a thin marker for a lone harvest date", () => {
    expect(barSpan({}, r, TODAY)).toBeNull();
    expect(barSpan({ harvest: "2026-07-20" }, r, TODAY).width).toBeGreaterThan(0);
  });
});

describe("seasonProgress", () => {
  it("is 0 for planning and 100 for harvested", () => {
    expect(seasonProgress({ status: "planning" }, TODAY)).toBe(0);
    expect(seasonProgress({ status: "harvested" }, TODAY)).toBe(100);
  });
  it("is null without both dates and a share of the span otherwise", () => {
    expect(seasonProgress({ status: "growing", sowing: "2026-03-10" }, TODAY)).toBeNull();
    expect(seasonProgress({ status: "growing", sowing: "2026-06-04", harvest: "2026-06-24" }, TODAY)).toBe(50);
    expect(seasonProgress({ status: "growing", sowing: "2026-01-01", harvest: "2026-02-01" }, TODAY)).toBe(100);
  });
});

describe("rollupStatus", () => {
  it("rolls sub-fields up to one status", () => {
    expect(rollupStatus([])).toBe("planning");
    expect(rollupStatus([{ status: "harvested" }, { status: "harvested" }])).toBe("harvested");
    expect(rollupStatus([{ status: "sown" }, { status: "growing" }])).toBe("growing");
    expect(rollupStatus([{ status: "sown" }, { status: "planning" }])).toBe("sown");
    expect(rollupStatus([{ status: "planning" }, { status: "harvested" }])).toBe("planning");
  });
});

describe("nextEvent", () => {
  it("finds the nearest harvest and describes it", () => {
    const e = nextEvent(
      [
        { name: "A", status: "growing", harvestDate: "2026-08-01" },
        { name: "B", status: "growing", harvestDate: "2026-07-20" },
      ],
      TODAY
    );
    expect(e).toMatchObject({ name: "B", type: "harvest", days: 36 });
    expect(nextEventText(e)).toBe("Harvest in 36 days");
  });
  it("puts an overdue harvest first and ignores harvested fields", () => {
    const e = nextEvent(
      [
        { name: "A", status: "growing", harvestDate: "2026-06-13" },
        { name: "B", status: "growing", harvestDate: "2026-06-20" },
        { name: "C", status: "harvested", harvestDate: "2026-01-01" },
      ],
      TODAY
    );
    expect(e.name).toBe("A");
    expect(nextEventText(e)).toBe("Harvest overdue by 1 day");
  });
  it("uses a sowing date for a planning field and returns null when nothing is dated", () => {
    const e = nextEvent([{ name: "A", status: "planning", sowingDate: "2026-06-14" }], TODAY);
    expect(nextEventText(e)).toBe("Sowing today");
    expect(nextEvent([{ name: "A", status: "growing" }], TODAY)).toBeNull();
    expect(nextEventText(null)).toBe("");
  });
});

describe("attentionText", () => {
  it("turns a code into a sentence about the field", () => {
    expect(attentionText("no-variety", { name: "South-1" })).toBe("South-1 has no variety assigned");
    expect(attentionText("harvest-overdue", { name: "N2" })).toBe("N2 is past its harvest date");
    expect(attentionText("mystery", { name: "N2" })).toBe("");
  });
});

describe("log dates", () => {
  it("adds the year only for other years", () => {
    expect(formatLogDate("2026-06-02T00:00:00", TODAY)).toBe("2 Jun");
    expect(formatLogDate("2025-12-31", TODAY)).toBe("31 Dec 2025");
    expect(formatLogDate("x", TODAY)).toBe("");
  });
  it("formats today for a date input", () => {
    expect(todayInputValue(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});
