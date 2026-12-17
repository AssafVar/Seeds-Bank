import { resetIndexedDb } from "../test-utils/idb";
import { deleteOwnOfflineDatabase } from "./offlineAccountData";
import { openForUser } from "./offlineStore";

const A = "AAAAAAAAAAAAAAAAAAAAAA";
const B = "BBBBBBBBBBBBBBBBBBBBBB";

describe("deleteOwnOfflineDatabase (the account-delete exception)", () => {
  beforeEach(() => resetIndexedDb());

  it("removes the deleted user's own database and leaves everyone else's alone", async () => {
    const a = await openForUser(A);
    await a.addItem({ id: "o1", kind: "observation", projectId: "p", plantId: "pl", payload: {}, createdAt: "x" });
    a.close();
    const b = await openForUser(B);
    await b.addItem({ id: "o2", kind: "observation", projectId: "p", plantId: "pl", payload: {}, createdAt: "x" });
    b.close();

    expect(await deleteOwnOfflineDatabase(A)).toBe(true);

    const bAgain = await openForUser(B);
    expect((await bAgain.getItems()).items.map((i) => i.id)).toEqual(["o2"]);
    bAgain.close();
    const aAgain = await openForUser(A);
    expect(await aAgain.hasData()).toBe(false); // a fresh, empty database
    aAgain.close();
  });

  it("closes through a connection that is still open (it lets go on versionchange)", async () => {
    const a = await openForUser(A);
    await a.addItem({ id: "o1", kind: "observation", projectId: "p", plantId: "pl", payload: {}, createdAt: "x" });
    expect(await deleteOwnOfflineDatabase(A)).toBe(true);
    a.close();
    const again = await openForUser(A);
    expect((await again.getItems()).items).toEqual([]);
    again.close();
  });

  it("refuses an id that is not a user id and never touches anything", async () => {
    const del = jest.fn();
    expect(await deleteOwnOfflineDatabase("../x", { idb: { deleteDatabase: del } })).toBe(false);
    expect(await deleteOwnOfflineDatabase(undefined, { idb: { deleteDatabase: del } })).toBe(false);
    expect(del).not.toHaveBeenCalled();
  });

  it("deletes the database named for that id and no other", async () => {
    const del = jest.fn(() => {
      const req = {};
      setTimeout(() => req.onsuccess?.(), 0);
      return req;
    });
    expect(await deleteOwnOfflineDatabase(A, { idb: { deleteDatabase: del } })).toBe(true);
    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith(`sb-${A}`);
  });

  it("gives up (false) when the browser stays blocked", async () => {
    const del = jest.fn(() => ({}));
    expect(await deleteOwnOfflineDatabase(A, { idb: { deleteDatabase: del }, wait: 10 })).toBe(false);
  });
});
