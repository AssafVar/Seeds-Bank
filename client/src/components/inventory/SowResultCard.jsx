import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import AlertTitle from "@mui/material/AlertTitle";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { seedlingsText, tagsText } from "../../libs/sowing";
import { linesUrl } from "./undoSowingFlow";

// What a sowing made, for the rest of the visit.
export default function SowResultCard({ sowing, projectId, onDismiss, onUndo }) {
  const groups = sowing.populations ?? [];
  return (
    <Alert severity="success" role="status" onClose={onDismiss} closeText="Dismiss" sx={{ alignItems: "flex-start", "& .MuiAlert-action": { pt: 0, mr: 0 }, "& .MuiAlert-action .MuiIconButton-root": { width: 44, height: 44 } }}>
      <AlertTitle>Sowing done</AlertTitle>
      <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
        {groups.map((g) => (
          <Typography key={g.id} component="li" variant="body2" sx={{ overflowWrap: "anywhere" }}>
            {`${g.label}: ${seedlingsText(g.plantCount)}${tagsText(g) ? `, ${tagsText(g)}` : ""}`}
          </Typography>
        ))}
      </Box>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mt: 1 }}>
        <Button variant="outlined" color="inherit" component={RouterLink} to={linesUrl(projectId, sowing)} sx={{ minHeight: 44 }}>View seedlings</Button>
        {sowing.canUndo && <Button color="inherit" onClick={onUndo} sx={{ minHeight: 44 }}>Undo sowing</Button>}
      </Box>
    </Alert>
  );
}
