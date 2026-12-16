import { matchPath } from "react-router-dom";

// The focused scoring screen (and any future sub-route under it). One place so
// the bottom bar and the update prompt agree on where they stay out of the way.
export const isScoreSessionPath = (pathname) =>
  Boolean(matchPath({ path: "/app/projects/:projectId/score", end: false }, pathname));
