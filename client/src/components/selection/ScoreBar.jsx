import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

// A flat 0 to 100 bar with the number beside it, so colour never carries the
// value. `score` null draws an empty dashed track and a dash.
export default function ScoreBar({ name, score, width = 48, height = 8, numberSx }) {
  const has = score !== null && score !== undefined;
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
      <Box
        role="img"
        aria-label={has ? `${name}: ${score} out of 100` : `${name}: no value`}
        sx={{ width, height, flexShrink: 0, borderRadius: height, overflow: "hidden", bgcolor: has ? "divider" : "transparent", border: has ? 0 : "1px dashed", borderColor: "divider" }}
      >
        {has && <Box sx={{ width: `${Math.max(0, Math.min(100, score))}%`, height: "100%", bgcolor: "primary.main" }} />}
      </Box>
      <Typography component="span" variant="body2" aria-hidden="true" sx={{ fontWeight: 600, minWidth: 24, ...numberSx }}>
        {has ? score : "–"}
      </Typography>
    </Box>
  );
}
