import React, { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import AddIcon from "@mui/icons-material/Add";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import GrassIcon from "@mui/icons-material/Grass";

const linesPath = (id) => `/app/projects/${encodeURIComponent(id)}/lines`;

// Responsive on purpose: MenuItem sets minHeight "auto" in an sm media query, which
// would beat a plain value.
const menuRowSx = { minHeight: { xs: 44 }, maxWidth: 320 };
const ellipsisSx = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 };

export default function QuickActions({ projects = [], projectCount = projects.length, isMobile = false, onNewProject }) {
  const [anchor, setAnchor] = useState(null);
  const latest = projects[0];
  const width = { width: isMobile ? "100%" : "auto" };
  const btn = { minHeight: 44, ...width };

  return (
    <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", flexDirection: isMobile ? "column" : "row", width: isMobile ? "100%" : "auto" }}>
      <Button variant="contained" startIcon={<AddIcon />} onClick={onNewProject} sx={btn}>
        New project
      </Button>
      {projectCount === 1 && latest && (
        <Button variant="outlined" startIcon={<GrassIcon />} component={RouterLink} to={`${linesPath(latest.projectId)}?add=1`} sx={btn}>
          Add plant
        </Button>
      )}
      {projectCount > 1 && (
        <>
          <Button
            variant="outlined"
            startIcon={<GrassIcon />}
            aria-haspopup="menu"
            aria-expanded={anchor ? "true" : undefined}
            onClick={(e) => setAnchor(e.currentTarget)}
            sx={btn}
          >
            Add plant
          </Button>
          <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
            {projects.map((p) => (
              <MenuItem
                key={p.projectId}
                component={RouterLink}
                to={`${linesPath(p.projectId)}?add=1`}
                onClick={() => setAnchor(null)}
                sx={menuRowSx}
                title={p.projectName}
              >
                <Box component="span" sx={ellipsisSx}>{p.projectName}</Box>
              </MenuItem>
            ))}
            {projectCount > projects.length && (
              <MenuItem component={RouterLink} to="/app/projects" onClick={() => setAnchor(null)} sx={menuRowSx}>
                All projects
              </MenuItem>
            )}
          </Menu>
        </>
      )}
      {latest && (
        <Button
          variant="outlined"
          startIcon={<FolderOpenOutlinedIcon />}
          component={RouterLink}
          to={linesPath(latest.projectId)}
          title={`Open ${latest.projectName}`}
          sx={{ ...btn, maxWidth: isMobile ? "100%" : 280, justifyContent: isMobile ? "center" : "flex-start" }}
        >
          <Box component="span" sx={ellipsisSx}>Open {latest.projectName}</Box>
        </Button>
      )}
    </Box>
  );
}
