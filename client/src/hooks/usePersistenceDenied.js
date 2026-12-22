import { useCallback, useSyncExternalStore } from "react";
import { persistenceDenied, subscribePersistence } from "../libs/offlineStorage";
import useAuth from "./useAuth";

// true when the browser refused to keep this person's offline data safe from clean-up (common on
// iPhone). Only a refusal that happened in this visit; nothing is stored for it.
export default function usePersistenceDenied() {
  const userId = useAuth()?.activeUser?.userId ?? null;
  const getSnapshot = useCallback(() => (userId ? persistenceDenied(userId) : false), [userId]);
  return useSyncExternalStore(subscribePersistence, getSnapshot, getSnapshot);
}
