import React from "react";
import { Link as RouterLink, Navigate, useParams } from "react-router-dom";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import NavigateNextIcon from "@mui/icons-material/NavigateNext";
import { findAdminSection } from "./adminSections";

// /app/admin/:section. An unknown section goes back to the overview.
function AdminSectionPage() {
  const { section: sectionId } = useParams();
  const section = findAdminSection(sectionId);
  if (!section) return <Navigate to="/app/admin" replace />;
  const Section = section.Component;

  return (
    <Box>
      <Breadcrumbs aria-label="Breadcrumb" separator={<NavigateNextIcon fontSize="small" />} sx={{ mb: 1.5 }}>
        <Link component={RouterLink} to="/app/admin" underline="hover" sx={{ display: "inline-flex", alignItems: "center", minHeight: 44 }}>
          Admin
        </Link>
        <Typography color="text.primary" aria-current="page">
          {section.label}
        </Typography>
      </Breadcrumbs>
      <Section />
    </Box>
  );
}

export default AdminSectionPage;
