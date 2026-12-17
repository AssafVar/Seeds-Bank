import { useCallback, useEffect, useSyncExternalStore } from "react";
import { offlineAvailability } from "../libs/offlineAvailability";
import useAuth from "./useAuth";

// { available, blocked, reason, warningDismissed, dismissWarning }
//   available  true only once the check proved the phone can keep offline data.
//              The Offline chip shows only then (it must not promise too much).
//   blocked    true when storage is blocked (private window): show the warning.
export default function useOfflineAvailable() {
  const { activeUser } = useAuth() ?? {};
  const userId = activeUser?.userId;
  const getSnapshot = useCallback(() => offlineAvailability.getSnapshot(userId), [userId]);
  const snap = useSyncExternalStore(offlineAvailability.subscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    offlineAvailability.ensure(userId);
  }, [userId]);
  return {
    available: snap.status === "available",
    blocked: snap.status === "unavailable" && snap.reason === "unavailable",
    reason: snap.reason,
    warningDismissed: snap.dismissed,
    dismissWarning: useCallback(() => offlineAvailability.dismissWarning(userId), [userId]),
  };
}
