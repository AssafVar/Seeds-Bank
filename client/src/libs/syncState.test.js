import { breakdownText, chipText, deriveChipState, minutesUntil, reasonFor, summarizeItems, tappedTime, DEFAULT_REASON } from "./syncState";

const base = { offline: false, waiting: 0, attention: 0, needsSignIn: false, running: false, progress: { done: 0, total: 0 }, waitingVisible: true, justSent: false };
const chip = (o) => deriveChipState({ ...base, ...o });

describe("deriveChipState precedence", () => {
  it("shows nothing when nothing waits", () => {
    expect(chip({})).toBeNull();
    expect(chip({ offline: true })).toBeNull(); // the plain Offline chip is the slot's own
  });
  it("offline with items waiting beats everything, and keeps the attention count", () => {
    expect(chip({ offline: true, waiting: 3, attention: 1, needsSignIn: true, running: true })).toMatchObject({ kind: "offline", waiting: 3, attention: 1 });
  });
  it("sign in beats sending and attention (online)", () => {
    expect(chip({ waiting: 2, attention: 1, needsSignIn: true, running: true })).toMatchObject({ kind: "signin" });
  });
  it("sign in without anything waiting shows nothing", () => {
    expect(chip({ needsSignIn: true })).toBeNull();
  });
  it("sending beats attention while the run lasts; attention shows when it ends", () => {
    expect(chip({ waiting: 5, attention: 2, running: true, progress: { done: 1, total: 6 } })).toMatchObject({ kind: "sending", done: 1, total: 6 });
    expect(chip({ waiting: 0, attention: 2 })).toMatchObject({ kind: "attention" });
    expect(chip({ waiting: 0, attention: 2, justSent: true })).toMatchObject({ kind: "attention" });
  });
  it("the sending total never goes down when items are added during the run", () => {
    expect(chip({ waiting: 9, running: true, progress: { done: 4, total: 6 } })).toMatchObject({ done: 4, total: 13 });
  });
  it("a value online does not flash a chip until it has waited a moment", () => {
    expect(chip({ waiting: 1, waitingVisible: false })).toBeNull();
    expect(chip({ waiting: 1, running: true, waitingVisible: false })).toBeNull();
    expect(chip({ waiting: 1, waitingVisible: true })).toMatchObject({ kind: "waiting" });
  });
  it("all sent shows after a clean run only", () => {
    expect(chip({ justSent: true })).toMatchObject({ kind: "sent" });
  });
});

describe("chipText", () => {
  it("gives a long label, a short label and a full sentence for the screen reader", () => {
    expect(chipText({ kind: "offline", waiting: 3, attention: 0 })).toEqual({ label: "Offline, 3 waiting", short: "3", aria: "Offline, 3 waiting. Open details." });
    expect(chipText({ kind: "offline", waiting: 2, attention: 1 }).aria).toBe("Offline, 3 waiting, 1 needs attention. Open details.");
    expect(chipText({ kind: "signin" })).toMatchObject({ label: "Sign in to send", short: "Sign in" });
    expect(chipText({ kind: "sending", done: 12, total: 40 })).toMatchObject({ label: "Sending 12 of 40", short: "12/40" });
    expect(chipText({ kind: "attention", attention: 1 }).label).toBe("1 needs attention");
    expect(chipText({ kind: "attention", attention: 3 }).label).toBe("3 need attention");
    expect(chipText({ kind: "waiting", waiting: 3 })).toMatchObject({ label: "3 waiting", short: "3" });
    expect(chipText({ kind: "sent" })).toMatchObject({ label: "All sent", short: "Sent" });
  });
  it("caps big numbers at 999+", () => {
    expect(chipText({ kind: "waiting", waiting: 1500 }).label).toBe("999+ waiting");
  });
});

describe("summaries and words", () => {
  it("counts waiting, attention, values and photos", () => {
    const items = [
      { kind: "observation", status: "pending" },
      { kind: "observation", status: "sending" },
      { kind: "photo", status: "pending" },
      { kind: "observation", status: "attention" },
    ];
    expect(summarizeItems(items)).toEqual({ waiting: 3, attention: 1, values: 3, photos: 1, valuesWaiting: 2, photosWaiting: 1 });
  });
  it("breakdown leaves zero parts out", () => {
    expect(breakdownText(2, 1)).toBe("2 values, 1 photo");
    expect(breakdownText(0, 2)).toBe("2 photos");
    expect(breakdownText(1, 0)).toBe("1 value");
  });
  it("tapped time is today's clock or a date and clock", () => {
    const now = new Date(2026, 11, 17, 18, 0);
    expect(tappedTime(new Date(2026, 11, 17, 14, 5).toISOString(), now)).toBe("14:05");
    expect(tappedTime(new Date(2026, 11, 12, 9, 3).toISOString(), now)).toBe("12 Dec, 09:03");
    expect(tappedTime("nonsense", now)).toBe("");
  });
  it("maps server codes to plain words and falls back for unknown ones", () => {
    expect(reasonFor("plant_not_found")).toBe("This plant is no longer in the project.");
    expect(reasonFor("project_unavailable")).toBe("You no longer have access to this project.");
    expect(reasonFor("something_new")).toBe(DEFAULT_REASON);
    expect(reasonFor(undefined)).toBe(DEFAULT_REASON);
  });
  it("minutes are rounded up and never below one", () => {
    expect(minutesUntil(1000 + 90_000, 1000)).toBe(2);
    expect(minutesUntil(1000, 1000)).toBe(1);
  });
});
