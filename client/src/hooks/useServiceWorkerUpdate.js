import { useSyncExternalStore } from "react";
import { serviceWorkerUpdates } from "../serviceWorkerRegistration";

// { status: "idle" | "waiting" | "applying" | "stuck", dismissed, apply(), dismiss() }
export default function useServiceWorkerUpdate() {
  const state = useSyncExternalStore(
    serviceWorkerUpdates.subscribe,
    serviceWorkerUpdates.getSnapshot,
    serviceWorkerUpdates.getSnapshot
  );
  return { ...state, apply: serviceWorkerUpdates.apply, dismiss: serviceWorkerUpdates.dismiss };
}
