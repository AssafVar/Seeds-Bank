import React from "react";
import { Route, Routes } from "react-router-dom";
import ProjectItem from "../components/projects/ProjectItem.jsx";
import FieldsPage from "../pages/projects/FieldsPage.jsx";
import ProjectLayout from "../routes/ProjectLayout.jsx";
import { renderWithProviders } from "./renderWithProviders.jsx";

// Renders the real project route tree (layout + the three sections), the way
// App.js wires it, so section tests get their outlet context from ProjectLayout.
export function ProjectRoutes() {
  return (
    <Routes>
      <Route path="/app/projects/:projectId" element={<ProjectLayout />}>
        <Route path="lines" element={<ProjectItem section="lines" />} />
        <Route path="fields" element={<FieldsPage />} />
        <Route path="varieties" element={<ProjectItem section="varieties" />} />
      </Route>
      <Route path="/app/projects" element={<div>Projects list</div>} />
    </Routes>
  );
}

export const renderProjectRoutes = (options = {}, extra = null) =>
  renderWithProviders(
    <>
      <ProjectRoutes />
      {extra}
    </>,
    options
  );
