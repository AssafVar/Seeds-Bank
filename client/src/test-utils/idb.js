// Installs an in-memory IndexedDB for Jest (jsdom has none). Import this file
// first in a test that touches libs/offlineStore. `structuredClone` is missing
// in the Jest 27 jsdom environment, so a small shim stands in for it.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";

if (typeof window.structuredClone !== "function") {
  // Good enough for the plain data, ArrayBuffers and Dates the store holds.
  // It does NOT clone Blob, Map, Set or Error (the real structuredClone does):
  // the store keeps photos as ArrayBuffers for that reason.
  const clone = (value) => {
    if (value instanceof ArrayBuffer) return value.slice(0);
    if (ArrayBuffer.isView(value)) return new value.constructor(value);
    if (value instanceof Date) return new Date(value.getTime());
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)]));
    }
    return value;
  };
  window.structuredClone = clone;
}

// A fresh, empty database factory; call in beforeEach for isolation.
export function resetIndexedDb() {
  window.indexedDB = new IDBFactory();
}
