import React from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { resetIndexedDb } from "../test-utils/idb";
import { offlineAvailability } from "../libs/offlineAvailability";
import authContext from "../contexts/AuthContext";
import useOfflineAvailable from "./useOfflineAvailable";

const USER = "A".repeat(22);
const wrapperFor = (userId) =>
  function Wrapper({ children }) {
    const value = React.useMemo(() => ({ activeUser: userId ? { userId } : null }), []);
    return <authContext.Provider value={value}>{children}</authContext.Provider>;
  };

describe("useOfflineAvailable", () => {
  beforeEach(() => {
    resetIndexedDb();
    offlineAvailability.reset();
  });

  it("is available once the scratch write works", async () => {
    const { result } = renderHook(() => useOfflineAvailable(), { wrapper: wrapperFor(USER) });
    expect(result.current.available).toBe(false);
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.blocked).toBe(false);
  });

  it("is blocked, with a warning to show, when IndexedDB is not there", async () => {
    const saved = window.indexedDB;
    delete window.indexedDB;
    try {
      const { result } = renderHook(() => useOfflineAvailable(), { wrapper: wrapperFor(USER) });
      await waitFor(() => expect(result.current.blocked).toBe(true));
      expect(result.current.available).toBe(false);
      expect(result.current.warningDismissed).toBe(false);
      act(() => result.current.dismissWarning());
      expect(result.current.warningDismissed).toBe(true);
    } finally {
      window.indexedDB = saved;
    }
  });

  it("checks nothing for a signed-out visitor or an invalid user id", async () => {
    const { result } = renderHook(() => useOfflineAvailable(), { wrapper: wrapperFor(null) });
    expect(result.current).toMatchObject({ available: false, blocked: false });
    renderHook(() => useOfflineAvailable(), { wrapper: wrapperFor("u1") });
    expect(offlineAvailability.getSnapshot("u1").status).toBe("unknown");
  });
});
