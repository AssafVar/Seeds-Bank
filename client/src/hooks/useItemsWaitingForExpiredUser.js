import { useEffect, useState } from "react";
import { openForUser } from "../libs/offlineStore";

// For the sign-in page only: does the account whose login ran out still have
// data on this phone? Reads that one user's own store (the id comes from
// the expired session itself) and answers yes or no, never a count or a name.
// Without an expired session it opens nothing.
export default function useItemsWaitingForExpiredUser(activeUser, open = openForUser) {
  const [waiting, setWaiting] = useState(false);
  const userId = activeUser?.expired ? activeUser.userId : null;
  useEffect(() => {
    if (!userId) {
      setWaiting(false);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      let store;
      try {
        store = await open(userId);
        // Real records only (items, photos, bundles): an empty or freshly probed database is "no".
        const has = await store.hasData();
        if (!cancelled) setWaiting(has);
      } catch (e) {
        if (!cancelled) setWaiting(false);
      } finally {
        store?.close();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, open]);
  return waiting;
}
