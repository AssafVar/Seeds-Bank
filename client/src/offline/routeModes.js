import { matchPath } from "react-router-dom";

// Which signed-in routes work without a valid token. PR 6 ships the list empty:
// nothing is offline-capable yet. PR 7 adds the Score session route. The full
// route-mode registry (network / offline / static) for the "Needs signal" gate
// grows from here in the next PR.
export const OFFLINE_CAPABLE = [];

export function isOfflineCapable(pathname) {
  return OFFLINE_CAPABLE.some((pattern) => matchPath({ path: pattern, end: false }, pathname));
}
