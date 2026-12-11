import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SpaOutlinedIcon from "@mui/icons-material/SpaOutlined";
import SwapHorizOutlinedIcon from "@mui/icons-material/SwapHorizOutlined";
import StarOutlineIcon from "@mui/icons-material/StarOutline";
import TuneOutlinedIcon from "@mui/icons-material/TuneOutlined";

export default function SelectHeader({ isMobile, projectId, projectName, subtitle, onBack, targetsTo, targetsState, onSuggest, suggestDisabled, suggestHint, suggestRef, hideActions, showSelfed, onSelfed, selfedRef, onCrossed, crossedRef }) {
  const suggest = (
    <Tooltip title={suggestDisabled ? suggestHint : ""}>
      <Box component="span" sx={{ display: { xs: "block", sm: "inline-block" }, flexBasis: { xs: "100%", sm: "auto" } }}>
        <Button ref={suggestRef} variant="outlined" disabled={suggestDisabled} startIcon={<StarOutlineIcon />} onClick={onSuggest} sx={{ minHeight: 44, width: { xs: "100%", sm: "auto" } }}>
          Suggest best plants
        </Button>
      </Box>
    </Tooltip>
  );
  return (
    <Box sx={{ display: "grid", gap: 1, mb: 2 }}>
      {!isMobile && (
        <Breadcrumbs aria-label="Breadcrumb">
          <Typography component={RouterLink} to="/app/projects" color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>Projects</Typography>
          <Typography component={RouterLink} to={`/app/projects/${encodeURIComponent(projectId)}/lines`} color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>
            {projectName ?? "Project"}
          </Typography>
          <Typography component={RouterLink} to={`/app/projects/${encodeURIComponent(projectId)}/lines`} color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>Lines</Typography>
          <Typography variant="body2" color="text.primary">Select plants</Typography>
        </Breadcrumbs>
      )}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
        {isMobile && (
          <IconButton aria-label="Back to Lines" onClick={onBack} sx={{ width: 44, height: 44, ml: -1 }}>
            <ArrowBackIcon />
          </IconButton>
        )}
        <Typography component="h1" variant="h1" noWrap sx={{ minWidth: 0 }}>Select plants</Typography>
      </Box>
      {subtitle && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{subtitle}</Typography>}
      {!hideActions && (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, justifyContent: { sm: "space-between" } }}>
          <Button component={RouterLink} to={targetsTo} state={targetsState} startIcon={<TuneOutlinedIcon />} sx={{ minHeight: 44 }}>Edit targets</Button>
          {suggest}
          {showSelfed && (
            <Button ref={selfedRef} variant="outlined" startIcon={<SpaOutlinedIcon />} onClick={onSelfed} sx={{ minHeight: 44, width: { xs: "100%", sm: "auto" } }}>
              Mark selfed
            </Button>
          )}
          {showSelfed && (
            <Button ref={crossedRef} variant="outlined" startIcon={<SwapHorizOutlinedIcon />} onClick={onCrossed} sx={{ minHeight: 44, width: { xs: "100%", sm: "auto" } }}>
              Mark crossed
            </Button>
          )}
        </Box>
      )}
    </Box>
  );
}
