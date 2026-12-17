import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import StorageBlockedAlert from "../offline/StorageBlockedAlert";
import { pluralLines, pluralPopulations } from "../../libs/homeFormat";
import { pluralPlants } from "../../libs/pedigree";

// "N plants · N lines · N populations". The empty Founders line is not counted
// as a line, the same rule the plants tab uses.
export const projectStats = (lines = []) => {
  const plants = lines.reduce((n, l) => n + (l.plantCount ?? 0), 0);
  const lineCount = lines.filter((l) => !(l.isFounders && (l.plantCount ?? 0) === 0)).length;
  const populations = lines.reduce((n, l) => n + (l.populations?.length ?? 0), 0);
  return `${pluralPlants(plants)} · ${pluralLines(lineCount)} · ${pluralPopulations(populations)}`;
};

const touchLink = { display: "inline-flex", alignItems: "center", minHeight: 44 };

// Breadcrumb (a back link on phones), the project name as the page h1, and the
// live stats line.
export default function ProjectHeader({ name, lines, isPhone }) {
  return (
    <Box sx={{ mb: 1 }}>
      {isPhone ? (
        <Link component={RouterLink} to="/app/projects" underline="hover" color="text.secondary" sx={{ ...touchLink, gap: 0.5 }}>
          <ArrowBackIcon fontSize="small" aria-hidden="true" />
          Projects
        </Link>
      ) : (
        <Breadcrumbs aria-label="Breadcrumb" sx={{ color: "text.secondary" }}>
          <Link component={RouterLink} to="/app/projects" underline="hover" color="inherit" sx={touchLink}>
            Projects
          </Link>
          <Typography color="text.primary" aria-current="page" noWrap sx={{ maxWidth: 360 }}>
            {name}
          </Typography>
        </Breadcrumbs>
      )}
      <Typography variant="h4" component="h1" sx={{ mt: 0.5, wordBreak: "break-word" }}>
        {name}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5 }}>
        {projectStats(lines)}
      </Typography>
      <StorageBlockedAlert sx={{ mt: 1.5 }} />
    </Box>
  );
}
