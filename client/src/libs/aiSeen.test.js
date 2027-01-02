import { AI_SEEN_KEY, MAX_SEEN, markSeen, readSeen, unmarkSeen } from "./aiSeen";

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

it("keeps run ids only, once each, and forgets one on undo", () => {
  markSeen("a1");
  markSeen("b2");
  markSeen("a1");
  expect(JSON.parse(localStorage.getItem(AI_SEEN_KEY))).toEqual(["b2", "a1"]);
  unmarkSeen("a1");
  expect(readSeen()).toEqual(["b2"]);
});

it("refuses anything that is not an id, and ignores damaged storage", () => {
  markSeen("Roma × Brandywine");
  markSeen(null);
  expect(readSeen()).toEqual([]);
  localStorage.setItem(AI_SEEN_KEY, "{broken");
  expect(readSeen()).toEqual([]);
  localStorage.setItem(AI_SEEN_KEY, JSON.stringify(["a1", 5, { x: 1 }, "<b>"]));
  expect(readSeen()).toEqual(["a1"]);
});

it("keeps the newest ids when the list is full", () => {
  localStorage.setItem(AI_SEEN_KEY, JSON.stringify(Array.from({ length: MAX_SEEN }, (_, i) => `a${i}`)));
  markSeen("b1");
  const list = readSeen();
  expect(list).toHaveLength(MAX_SEEN);
  expect(list[0]).toBe("a1");
  expect(list[MAX_SEEN - 1]).toBe("b1");
});

it("still works for this visit when storage is blocked", () => {
  jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
  jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
  markSeen("c3");
  expect(readSeen()).toContain("c3");
});
