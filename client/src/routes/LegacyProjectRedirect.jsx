import React from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";

// Old URLs: /projects/:id (with ?tab=0|1|2) and /projects/:id/fields. The
// target is built from a fixed list of sections, never from the query string;
// the query is not carried over.
const TAB_SECTIONS = { "1": "fields", "2": "varieties" };

export function legacyProjectTarget(projectId, search, forcedSection) {
  const section = forcedSection ?? TAB_SECTIONS[new URLSearchParams(search).get("tab")] ?? "lines";
  return `/app/projects/${encodeURIComponent(projectId)}/${section}`;
}

function LegacyProjectRedirect({ section }) {
  const { projectId } = useParams();
  const { search } = useLocation();
  return <Navigate to={legacyProjectTarget(projectId, search, section)} replace />;
}

export default LegacyProjectRedirect;
