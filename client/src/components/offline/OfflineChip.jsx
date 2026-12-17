import React from "react";
import Box from "@mui/material/Box";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import { offlineChipSx } from "../../styles/offlineStyle";

// "Offline": neutral, not a button (no tab stop), not a live region (the one
// region in the shell announces). Offline is a normal state in the field, so
// it never uses error or warning colours.
export default function OfflineChip() {
  return (
    <Box sx={offlineChipSx}>
      <CloudOffOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} aria-hidden="true" />
      <span>Offline</span>
    </Box>
  );
}
