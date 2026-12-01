import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

const chipSx = {
  minHeight: 44,
  minWidth: 44,
  px: 1.5,
  display: "inline-flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  border: 1,
  borderColor: "divider",
  borderRadius: 2,
  fontSize: 14,
};

// What the trait looks like when someone records it. Look only: not focusable,
// hidden from assistive tech (the form fields above carry the same facts).
export default function TraitPreview({ type, name, unit, levels = [], options = [] }) {
  const labels = (type === "scale" ? levels : options).map((l) => l.trim()).filter(Boolean);
  const shownLevels = type === "scale" && labels.length === 0 ? ["Low", "High"] : labels;
  return (
    <Box aria-hidden="true" data-testid="trait-preview">
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
        How it looks when recording
      </Typography>
      <Box sx={{ p: 1.5, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "action.hover", pointerEvents: "none" }}>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>{name.trim() || "Trait"}</Typography>
        {type === "number" && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Box sx={{ ...chipSx, flex: 1, alignItems: "flex-start", color: "text.secondary", bgcolor: "background.paper" }}>0</Box>
            {unit.trim() && <Typography color="text.secondary">{unit.trim()}</Typography>}
          </Box>
        )}
        {type === "scale" && (
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            {shownLevels.map((l, i) => (
              <Box key={`${i}-${l}`} sx={{ ...chipSx, bgcolor: "background.paper" }}>
                <b>{i + 1}</b>
                <Typography variant="caption" color="text.secondary">{l}</Typography>
              </Box>
            ))}
          </Box>
        )}
        {type === "category" && (
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            {labels.length === 0 && <Typography variant="body2" color="text.secondary">Options appear here.</Typography>}
            {labels.map((l, i) => (
              <Box key={`${i}-${l}`} sx={{ ...chipSx, bgcolor: "background.paper" }}>{l}</Box>
            ))}
          </Box>
        )}
        {type === "boolean" && (
          <Box sx={{ display: "flex", gap: 1 }}>
            {["Yes", "No"].map((l) => (
              <Box key={l} sx={{ ...chipSx, minWidth: 80, bgcolor: "background.paper" }}>{l}</Box>
            ))}
          </Box>
        )}
        {type === "text" && <Box sx={{ ...chipSx, minHeight: 72, alignItems: "flex-start", justifyContent: "flex-start", color: "text.secondary", bgcolor: "background.paper" }}>Short note</Box>}
      </Box>
    </Box>
  );
}
