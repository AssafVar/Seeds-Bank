import { matchPath } from "react-router-dom";

// Which routes work without signal, and which need it. PR 6 ships the
// offline-capable list empty: nothing works offline until PR 7 adds the Score
// session route here (and prepares its data).
export const OFFLINE_CAPABLE = [];

export function isOfflineCapable(pathname) {
  return OFFLINE_CAPABLE.some((pattern) => matchPath({ path: pattern, end: false }, pathname));
}

// Route modes:
//   offline  works with no signal once prepared (PR 7); the gate lets it mount
//   static   needs nothing from the server to show (landing, About, sign in)
//   network  loads its data from the server; with no signal the gate shows
//            "Needs signal" (or "Not ready for offline" for a project route)
// Default is "network", so a new page is safe until someone marks it otherwise.
// `kind` picks the words on the Needs signal page; `explicit` is true for a
// route listed here, so the public layout only gates the pages it knows.
const STATIC_ROUTES = ["/", "/welcome", "/about", "/signin", "/signup"];

const NETWORK_ROUTES = [
  { pattern: "/app/projects/:projectId/*", kind: "project" },
  { pattern: "/app/admin/*", kind: "admin" },
  { pattern: "/app/news", kind: "news" },
  { pattern: "/news", kind: "news" },
  { pattern: "/app/climate", kind: "climate" },
  { pattern: "/climate", kind: "climate" },
];

export function getRouteMode(pathname) {
  if (isOfflineCapable(pathname)) return { mode: "offline", kind: "generic", explicit: true };
  if (STATIC_ROUTES.some((pattern) => matchPath({ path: pattern, end: true }, pathname))) {
    return { mode: "static", kind: "generic", explicit: true };
  }
  const hit = NETWORK_ROUTES.find(({ pattern }) => matchPath({ path: pattern, end: true }, pathname));
  if (hit) return { mode: "network", kind: hit.kind, explicit: true };
  // "/app/admin" itself (the pattern above needs a section after it).
  if (matchPath({ path: "/app/admin", end: true }, pathname)) return { mode: "network", kind: "admin", explicit: true };
  return { mode: "network", kind: "generic", explicit: false };
}
