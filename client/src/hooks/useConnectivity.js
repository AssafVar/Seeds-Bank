import { useCallback, useEffect, useSyncExternalStore } from "react";
import { connectivity } from "../libs/connectivity";

// { status: "online" | "offline" | "checking", lastCheckedAt, recheck() }
export default function useConnectivity() {
  const snapshot = useSyncExternalStore(connectivity.subscribe, connectivity.getSnapshot, connectivity.getSnapshot);
  useEffect(() => {
    connectivity.start();
  }, []);
  const recheck = useCallback(() => connectivity.recheck(), []);
  return { status: snapshot.status, lastCheckedAt: snapshot.lastCheckedAt, recheck };
}
