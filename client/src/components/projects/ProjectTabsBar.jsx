import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import { getProjectSections } from "../../nav/navRegistry";

// Section tabs of a project page. `value` is the active section id; the
// sections come from the nav registry (or `sections`, for tests). Sticky, with
// an opaque background so the content scrolls underneath it.
function ProjectTabsBar({ projectId, value, sections }) {
  const items = getProjectSections(sections);
  const active = items.some((s) => s.id === value) ? value : false;
  return (
    <Box
      sx={{
        position: "sticky",
        top: 0,
        zIndex: (t) => t.zIndex.appBar - 1,
        bgcolor: "background.default",
        borderBottom: 1,
        borderColor: "divider",
        mb: 2,
      }}
    >
      <Tabs value={active} aria-label="Project sections" variant="scrollable" scrollButtons={false}>
        {items.map((section) => (
          <Tab
            key={section.id}
            value={section.id}
            label={section.label}
            component={RouterLink}
            to={`/app/projects/${encodeURIComponent(projectId)}/${section.path}`}
            sx={{ minHeight: 44, textTransform: "none" }}
          />
        ))}
      </Tabs>
    </Box>
  );
}

export default ProjectTabsBar;
