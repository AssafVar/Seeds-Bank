import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { pluralLines, pluralPopulations, relativeTime } from "../../libs/homeFormat";
import { pluralPlants } from "../../libs/pedigree";
import { panelSx, rowGrid, sectionHeadSx, sectionTitleSx } from "../../styles/appHomeStyle";

const linesPath = (p) => `/app/projects/${encodeURIComponent(p.projectId)}/lines`;

function Row({ project, now }) {
  return (
    <Box
      component={RouterLink}
      to={linesPath(project)}
      sx={{
        display: "grid",
        gridTemplateColumns: rowGrid,
        gap: 1.25,
        alignItems: "center",
        px: 1.75,
        minHeight: 52,
        color: "text.primary",
        textDecoration: "none",
        borderBottom: 1,
        borderColor: "divider",
        "&:last-child": { borderBottom: 0 },
        "&:hover": { bgcolor: "action.hover" },
      }}
    >
      <Typography noWrap sx={{ fontWeight: 700 }}>
        {project.projectName}
      </Typography>
      <Typography sx={{ fontVariantNumeric: "tabular-nums" }}>{project.plantCount}</Typography>
      <Typography>{project.lineCount}</Typography>
      <Typography color="text.secondary">{relativeTime(project.updatedAt, now)}</Typography>
      <ChevronRightIcon fontSize="small" aria-hidden />
    </Box>
  );
}

function Card({ project, now }) {
  return (
    <Box
      component={RouterLink}
      to={linesPath(project)}
      sx={{ ...panelSx, p: 2, display: "grid", gap: 0.75, color: "text.primary", textDecoration: "none", minHeight: 44 }}
    >
      <Typography sx={{ fontWeight: 700 }}>{project.projectName}</Typography>
      <Typography sx={{ fontSize: 22, fontWeight: 700 }}>{pluralPlants(project.plantCount)}</Typography>
      <Typography variant="body2" color="text.secondary">
        {pluralLines(project.lineCount)} · {pluralPopulations(project.populationCount)}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Updated {relativeTime(project.updatedAt, now)}
      </Typography>
    </Box>
  );
}

export default function ProjectsList({ projects, projectCount, isMobile, now = new Date() }) {
  return (
    <section aria-labelledby="home-projects">
      <Box sx={sectionHeadSx}>
        <Typography id="home-projects" variant="h2" sx={sectionTitleSx}>
          My projects
        </Typography>
        {isMobile ? (
          <Typography variant="body2" color="text.secondary">
            {projectCount}
          </Typography>
        ) : (
          <Button component={RouterLink} to="/app/projects" endIcon={<ChevronRightIcon />} sx={{ minHeight: 44 }}>
            All projects
          </Button>
        )}
      </Box>
      {isMobile ? (
        <Box sx={{ display: "grid", gap: 1.25 }}>
          {projects.map((p) => (
            <Card key={p.projectId} project={p} now={now} />
          ))}
          {projectCount > projects.length && (
            <Button component={RouterLink} to="/app/projects" sx={{ minHeight: 44 }}>
              All projects
            </Button>
          )}
        </Box>
      ) : (
        <Box sx={{ ...panelSx, overflow: "hidden" }}>
          <Box
            aria-hidden
            sx={{
              display: "grid",
              gridTemplateColumns: rowGrid,
              gap: 1.25,
              px: 1.75,
              minHeight: 34,
              alignItems: "center",
              fontSize: 13,
              fontWeight: 700,
              color: "text.secondary",
              borderBottom: 1,
              borderColor: "divider",
            }}
          >
            <span>Project</span>
            <span>Plants</span>
            <span>Lines</span>
            <span>Updated</span>
            <span />
          </Box>
          {projects.map((p) => (
            <Row key={p.projectId} project={p} now={now} />
          ))}
        </Box>
      )}
    </section>
  );
}
