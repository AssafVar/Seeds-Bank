import React from "react";
import { Outlet } from "react-router-dom";

// Parent of a project's sections (lines | fields | varieties). Each section
// loads what it needs; this only groups the routes.
function ProjectLayout() {
  return <Outlet />;
}

export default ProjectLayout;
