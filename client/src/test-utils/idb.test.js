import { openDB } from "idb";
import { resetIndexedDb } from "./idb";

describe("fake-indexeddb under Jest", () => {
  beforeEach(() => resetIndexedDb());

  it("writes and reads an ArrayBuffer", async () => {
    const db = await openDB("spike", 1, {
      upgrade(d) {
        d.createObjectStore("blobs", { keyPath: "id" });
      },
    });
    const bytes = new Uint8Array([1, 2, 3, 250]).buffer;
    await db.put("blobs", { id: "a", bytes });
    const back = await db.get("blobs", "a");
    expect(Array.from(new Uint8Array(back.bytes))).toEqual([1, 2, 3, 250]);
    db.close();
  });
});
