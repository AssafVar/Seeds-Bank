import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import { getProjectSections } from "../../nav/navRegistry";

// Section tabs of a project page. `value` is the active section id; the
// sections come from the nav registry (or `sections`, for tests).
function ProjectTabsBar({ projectId, value, sections }) {
  const items = getProjectSections(sections);
  const active = items.some((s) => s.id === value) ? value : false;
  return (
    <Tabs value={active} aria-label="Project sections" variant="scrollable" scrollButtons={false} sx={{ mt: 1, mb: 2 }}>
      {items.map((section) => (
        <Tab
          key={section.id}
          value={section.id}
          label={section.label}
          component={RouterLink}
          to={`/app/projects/${encodeURIComponent(projectId)}/${section.path}`}
          sx={{ minHeight: 44 }}
        />
      ))}
    </Tabs>
  );
}

export default ProjectTabsBar;
