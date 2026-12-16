import { resetIndexedDb } from "../test-utils/idb";
import { openForUser } from "./offlineStore";
import { OfflineFutureVersionError, OfflineStorageFullError, dbNameFor } from "./offlineStorage";
import { describeOfflineStoreContract, USER_A } from "../test-utils/describeOfflineStoreContract";
import { createMemoryBackend, openMemoryStoreForUser, putRawQueueRecord, rawDump } from "../test-utils/memoryOfflineStore";
import { openDB } from "idb";

async function rawIdb(userId) {
  // Plain connection at the current version, bypassing the store's validation.
  return openDB(dbNameFor(userId), 1);
}

describeOfflineStoreContract("idb", {
  reset: () => resetIndexedDb(),
  open: (userId) => openForUser(userId),
  putRaw: async (userId, record) => {
    // Make sure the database exists first.
    (await openForUser(userId)).close();
    const db = await rawIdb(userId);
    await db.put("queue", record);
    db.close();
  },
  failNextWrite: () => {
    const proto = window.IDBObjectStore.prototype;
    const original = proto.put;
    let calls = 0;
    proto.put = function put(...args) {
      calls += 1;
      if (calls === 2) {
        proto.put = original;
        throw new DOMException("full", "QuotaExceededError");
      }
      return original.apply(this, args);
    };
  },
  dumpAll: async () => {
    const out = [];
    const db = await rawIdb(USER_A);
    for (const name of ["queue", "meta", "blobs", "bundles"]) out.push(JSON.stringify(await db.getAll(name)));
    db.close();
    return out.join("\n");
  },
});

describeOfflineStoreContract("memory", (() => {
  let backend;
  return {
    reset: () => {
      backend = createMemoryBackend();
    },
    open: (userId) => openMemoryStoreForUser(backend, userId),
    putRaw: async (userId, record) => putRawQueueRecord(backend, userId, record),
    failNextWrite: () => {
      backend.failNextWrite = true;
    },
    dumpAll: async () => rawDump(backend),
  };
})());

describe("idb adapter specifics", () => {
  beforeEach(() => resetIndexedDb());

  it("names the database sb-{userId} and creates every store", async () => {
    const store = await openForUser(USER_A);
    store.close();
    const db = await openDB(`sb-${USER_A}`);
    expect(Array.from(db.objectStoreNames).sort()).toEqual(["blobs", "bundles", "meta", "queue"]);
    expect((await db.get("meta", "schema")).version).toBe(1);
    db.close();
  });

  it("a database written by a newer app version opens as OfflineFutureVersionError", async () => {
    const db = await openDB(`sb-${USER_A}`, 5, { upgrade: (d) => d.createObjectStore("queue", { keyPath: "id" }) });
    db.close();
    await expect(openForUser(USER_A)).rejects.toBeInstanceOf(OfflineFutureVersionError);
  });

  it("maps a real quota DOMException to OfflineStorageFullError on a bundle write", async () => {
    const store = await openForUser(USER_A);
    const proto = window.IDBObjectStore.prototype;
    const original = proto.put;
    proto.put = () => {
      proto.put = original;
      throw new DOMException("full", "QuotaExceededError");
    };
    await expect(store.putBundle({ projectId: "p", populationId: "g", serverTime: "t", data: {} })).rejects.toBeInstanceOf(
      OfflineStorageFullError
    );
    store.close();
  });

  it("a blocking upgrade request makes the old connection let go", async () => {
    const store = await openForUser(USER_A);
    const upgraded = await openDB(`sb-${USER_A}`, 2); // another tab upgrading
    upgraded.close();
    await expect(store.getItems()).rejects.toThrow();
  });
});
