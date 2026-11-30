import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import useAdminCounts from "../../hooks/useAdminCounts";
import { ADMIN_SECTIONS } from "./adminSections";
import { panelSx, iconDotSx, touchSx } from "../../styles/appHomeStyle";

function CountLine({ section, state, onRetry }) {
  if (!section.count) return <Typography variant="body2" color="text.secondary">Landing page text</Typography>;
  if (state.status === "loading") {
    return <Skeleton variant="text" width={72} height={32} aria-label={`Loading ${section.nouns}`} />;
  }
  if (state.status === "error") {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography variant="body2" color="error" role="alert">
          Couldn't load {section.nouns}
        </Typography>
        <Button size="small" onClick={onRetry} sx={touchSx} aria-label={`Retry loading ${section.nouns}`}>
          Retry
        </Button>
      </Box>
    );
  }
  return (
    <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
      <Typography component="span" sx={{ fontSize: 24, fontWeight: 650, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>
        {state.count}
      </Typography>
      <Typography component="span" variant="body2" color="text.secondary">
        {state.count === 1 ? section.noun : section.nouns}
      </Typography>
    </Box>
  );
}

function SectionCard({ section, state, onRetry }) {
  const Icon = section.icon;
  const isEmpty = section.count && state.status === "ready" && state.count === 0;
  return (
    <Box component="article" aria-labelledby={`admin-card-${section.id}`} sx={{ ...panelSx, p: 2, display: "flex", flexDirection: "column", gap: 1.25, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
        <Box sx={{ ...iconDotSx, width: 40, height: 40, borderRadius: 2.5 }}>
          <Icon />
        </Box>
        <Typography id={`admin-card-${section.id}`} component="h2" sx={{ fontSize: 16, fontWeight: 600 }}>
          {section.label}
        </Typography>
      </Box>
      <CountLine section={section} state={state} onRetry={onRetry} />
      <Typography variant="body2" color="text.secondary">
        {isEmpty ? `No ${section.nouns} yet. Add the first one.` : section.description}
      </Typography>
      <Box sx={{ display: "flex", gap: 1, mt: "auto", pt: 0.5, flexWrap: "wrap" }}>
        <Button component={RouterLink} to={`/app/admin/${section.id}`} variant="contained" sx={touchSx}>
          {section.count ? "Open" : "Edit content"}
        </Button>
        {section.count && (
          <Button
            component={RouterLink}
            to={`/app/admin/${section.id}?edit=new`}
            variant="outlined"
            startIcon={<AddIcon />}
            aria-label={`Add ${section.noun}`}
            sx={touchSx}
          >
            Add
          </Button>
        )}
      </Box>
    </Box>
  );
}

// /app/admin: one card per section with its item count and an Add shortcut.
function AdminOverviewPage() {
  const { counts, retry } = useAdminCounts();

  return (
    <Box>
      <Typography variant="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
        Admin
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 3 }}>
        Manage site content and reference data.
      </Typography>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0,1fr)", md: "repeat(2, minmax(0,1fr))" }, alignItems: "stretch" }}>
        {ADMIN_SECTIONS.map((section) => (
          <SectionCard
            key={section.id}
            section={section}
            state={counts[section.id] ?? { status: "ready", count: null }}
            onRetry={() => retry(section.id)}
          />
        ))}
      </Box>
    </Box>
  );
}

export default AdminOverviewPage;
