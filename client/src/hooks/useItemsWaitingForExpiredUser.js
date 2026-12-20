import { useEffect, useState } from "react";
import { openForUser } from "../libs/offlineStore";

// For the sign-in page only: does the account whose login ran out still have
// unsent items on this phone? Reads that one user's own store (the id comes from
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
        const { items, needsUpdate, corrupt } = await store.getItems();
        if (!cancelled) setWaiting(items.length + needsUpdate + corrupt > 0);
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
