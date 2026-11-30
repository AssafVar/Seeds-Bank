import { activityRow, activityTime, greeting, greetingText, parseUtc, relativeDay, relativeTime, summaryLine } from "./homeFormat";

jest.mock("../services/serverCalls", () => ({}));

const now = new Date("2026-11-28T10:00:00Z");

describe("homeFormat", () => {
  it.each([[0, "Good morning"], [11, "Good morning"], [12, "Good afternoon"], [17, "Good afternoon"], [18, "Good evening"], [23, "Good evening"]])(
    "greets at hour %i with %s",
    (hour, text) => expect(greeting(hour)).toBe(text)
  );

  it("drops the name part when there is no name", () => {
    expect(greetingText(9, "Assaf")).toBe("Good morning, Assaf");
    expect(greetingText(9, "  ")).toBe("Good morning");
    expect(greetingText(9, undefined)).toBe("Good morning");
  });

  it("builds the summary line with singular and plural", () => {
    const local = new Date(2026, 10, 28, 9);
    expect(summaryLine(local, 3, 524)).toBe("Saturday 28 November · 3 projects, 524 plants");
    expect(summaryLine(local, 1, 1)).toBe("Saturday 28 November · 1 project, 1 plant");
    expect(summaryLine(local, 0, 0)).toBe("Saturday 28 November · 0 projects, 0 plants");
  });

  it.each([
    ["2026-11-28T09:59:40Z", "just now"],
    ["2026-11-28T09:55:00Z", "5 minutes ago"],
    ["2026-11-28T07:00:00Z", "3 hours ago"],
    ["2026-11-27T10:00:00Z", "yesterday"],
    ["2026-11-25T10:00:00Z", "3 days ago"],
    ["2026-11-07T10:00:00Z", "3 weeks ago"],
    ["2026-08-28T10:00:00Z", "3 months ago"],
  ])("formats %s as %s", (value, text) => expect(relativeTime(value, now)).toBe(text));

  it("returns empty text for a bad date", () => expect(relativeTime("nope", now)).toBe(""));

  it("describes a plant, a population and a field log", () => {
    const base = { projectId: "p 1", projectName: "Tomato 2026" };
    expect(activityRow({ ...base, type: "plant", tag: "RA-F3-014", lineName: "Roma-A", kind: "F", generation: 3 })).toEqual({
      title: "Added plant RA-F3-014",
      detail: "Roma-A · F3 · Tomato 2026",
      to: "/app/projects/p%201/lines",
    });
    expect(activityRow({ ...base, type: "population", lineName: "Roma-A", kind: "F", generation: 3, season: "Summer", year: 2026 })).toEqual({
      title: "New population",
      detail: "Roma-A · F3 · Summer 2026 · Tomato 2026",
      to: "/app/projects/p%201/lines",
    });
    expect(activityRow({ ...base, type: "fieldLog", fieldName: "North-2", hoursWorked: 6 })).toEqual({
      title: "Logged 6 h on North-2",
      detail: "Tomato 2026",
      to: "/app/projects/p%201/fields",
    });
    // With the field id the row opens that field's notebook page.
    expect(activityRow({ ...base, type: "fieldLog", fieldId: 9, fieldName: "North-2", hoursWorked: 6 }).to).toBe(
      "/app/projects/p%201/fields/9"
    );
  });

  it("copes with missing optional fields", () => {
    expect(activityRow({ type: "plant", projectId: "p", projectName: "P", tag: "T" }).detail).toBe("P");
  });

  describe("server timestamps", () => {
    it("reads a timestamp without an offset as UTC, whatever the browser's time zone", () => {
      expect(parseUtc("2026-11-28T09:59:30.123456").getTime()).toBe(Date.UTC(2026, 10, 28, 9, 59, 30, 123));
    });

    it("keeps timestamps that already carry an offset", () => {
      expect(parseUtc("2026-11-28T09:59:30Z").getTime()).toBe(Date.UTC(2026, 10, 28, 9, 59, 30));
      expect(parseUtc("2026-11-28T11:59:30+02:00").getTime()).toBe(Date.UTC(2026, 10, 28, 9, 59, 30));
    });

    it("shows a just-created offset-less timestamp as just now", () => {
      expect(relativeTime("2026-11-28T09:59:40", now)).toBe("just now");
    });
  });

  describe("calendar days (work logs)", () => {
    // A local "now", so these hold in any time zone.
    const localNow = new Date(2026, 10, 28, 9, 30);
    it.each([
      ["2026-11-28T00:00:00", "today"],
      ["2026-11-27T00:00:00", "yesterday"],
      ["2026-11-25T00:00:00", "3 days ago"],
      ["2026-11-14T00:00:00", "2 weeks ago"],
      ["2026-09-28T00:00:00", "2 months ago"],
    ])("formats %s as %s", (value, text) => expect(relativeDay(value, localNow)).toBe(text));

    it("returns empty text for a bad date", () => expect(relativeDay("nope", localNow)).toBe(""));

    it("uses the day for field logs and the timestamp for the rest", () => {
      expect(activityTime({ type: "fieldLog", at: "2026-11-28T00:00:00" }, localNow)).toBe("today");
      expect(activityTime({ type: "plant", at: new Date(2026, 10, 28, 9, 29, 50).toISOString() }, localNow)).toBe("just now");
    });
  });
});
