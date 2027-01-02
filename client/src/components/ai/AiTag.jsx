import React from "react";
import Chip from "@mui/material/Chip";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";

// "AI, not confirmed": dashed and grey on purpose. It says where the value came from, not how good it is.
export default function AiTag({ label = "AI, not confirmed", solid = false }) {
  return (
    <Chip
      size="small"
      variant="outlined"
      icon={<AutoAwesomeOutlinedIcon />}
      label={label}
      sx={{ borderStyle: solid ? "solid" : "dashed", borderColor: "text.secondary", color: "text.secondary", "& .MuiChip-icon": { color: "text.secondary" } }}
    />
  );
}
