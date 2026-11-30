import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { relativeDay } from "../../libs/homeFormat";
import { panelSx } from "../../styles/appHomeStyle";

const linesPath = (p) => `/app/projects/${encodeURIComponent(p.project_id)}/lines`;

// Newest activity first, then A to Z.
export const sortProjects = (projects) =>
  [...projects].sort(
    (a, b) =>
      String(b.last_update ?? "").localeCompare(String(a.last_update ?? "")) ||
      String(a.project_name ?? "").localeCompare(String(b.project_name ?? ""), undefined, { sensitivity: "base" })
  );

// "2026-11-28" -> "28 Nov 2026" without a time zone shift.
export const formatDate = (value) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ""));
  if (!m) return "";
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
};

const headCellSx = { fontSize: 13, fontWeight: 700, color: "text.secondary", py: 0.75, whiteSpace: "nowrap" };
const rowSx = { "&:last-child td": { borderBottom: 0 }, "&:hover": { bgcolor: "action.hover" } };

export function ProjectsSkeleton() {
  return (
    <Box role="status" aria-label="Loading your projects" sx={{ ...panelSx, p: 2, display: "grid", gap: 1.5 }}>
      <Skeleton variant="text" />
      <Skeleton variant="text" />
      <Skeleton variant="text" />
      <Skeleton variant="text" />
    </Box>
  );
}

export function ProjectsError({ onRetry }) {
  return (
    <Alert
      severity="error"
      role="alert"
      action={
        <Button color="inherit" onClick={onRetry} sx={{ minHeight: 44 }}>
          Retry
        </Button>
      }
    >
      Could not load your projects. Check your connection and try again. Nothing was changed.
    </Alert>
  );
}

export function ProjectsEmpty({ onNewProject }) {
  return (
    <Box sx={{ ...panelSx, p: 4, textAlign: "center", display: "grid", gap: 1.5, justifyItems: "center" }}>
      <Typography variant="h2" sx={{ fontSize: 18, fontWeight: 700 }}>
        No projects yet
      </Typography>
      <Typography color="text.secondary">A project holds the lines, populations and plants of one breeding effort.</Typography>
      <Button variant="contained" startIcon={<AddIcon />} onClick={onNewProject} sx={{ minHeight: 44 }}>
        New project
      </Button>
    </Box>
  );
}

function ProjectCardRow({ project }) {
  return (
    <Box
      component={RouterLink}
      to={linesPath(project)}
      sx={{
        ...panelSx,
        p: 2,
        display: "grid",
        gridTemplateColumns: "minmax(0,1fr) auto",
        alignItems: "center",
        gap: 0.5,
        minHeight: 44,
        color: "text.primary",
        textDecoration: "none",
      }}
    >
      <Typography sx={{ fontWeight: 700 }} noWrap>
        {project.project_name}
      </Typography>
      <ChevronRightIcon fontSize="small" aria-hidden />
      <Typography variant="body2" color="text.secondary" sx={{ gridColumn: "1 / -1" }}>
        {project.plant_type} · Updated {relativeDay(project.last_update)}
      </Typography>
    </Box>
  );
}

export default function ProjectsTable({ projects, isMobile }) {
  const sorted = sortProjects(projects);

  if (isMobile) {
    return (
      <Box component="ul" sx={{ display: "grid", gap: 1.25, listStyle: "none", m: 0, p: 0 }}>
        {sorted.map((p) => (
          <li key={p.project_id}>
            <ProjectCardRow project={p} />
          </li>
        ))}
      </Box>
    );
  }

  return (
    <Box sx={{ ...panelSx, overflow: "hidden" }}>
      <Table aria-label="Projects">
        <TableHead>
          <TableRow>
            <TableCell sx={headCellSx}>Project</TableCell>
            <TableCell sx={headCellSx}>Plant type</TableCell>
            <TableCell sx={headCellSx}>Started</TableCell>
            <TableCell sx={headCellSx}>Last updated</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {sorted.map((p) => (
            <TableRow key={p.project_id} sx={rowSx}>
              <TableCell sx={{ py: 0, minHeight: 52 }}>
                <Box
                  component={RouterLink}
                  to={linesPath(p)}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    minHeight: 52,
                    fontWeight: 700,
                    color: "text.primary",
                    textDecoration: "none",
                    "&:hover": { textDecoration: "underline" },
                  }}
                >
                  {p.project_name}
                </Box>
              </TableCell>
              <TableCell>{p.plant_type}</TableCell>
              <TableCell sx={{ color: "text.secondary" }}>{formatDate(p.start_date)}</TableCell>
              <TableCell sx={{ color: "text.secondary" }}>{relativeDay(p.last_update)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Box>
  );
}
