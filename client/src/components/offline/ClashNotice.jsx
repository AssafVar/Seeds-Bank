import React from "react";
import Box from "@mui/material/Box";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";

// "2 values for A-014 today. Both are kept. The one tapped last, 14:12, is used."
// A plain line, not an Alert and not a live region (the session adds one sentence
// to its own announcement). Shared by the Score session and the plant sheet.
//   tag    the plant tag (rendered as text, kept to one line)
//   count  how many values that plant has for this trait on that day (2 or more)
//   time   the tap time of the one in use, already formatted ("14:12")
//   when   "today" or "on 5 Sep"
export function clashText({ tag, count, time, when = "today" }) {
  return `${count} values for ${tag} ${when}. Both are kept. The one tapped last, ${time}, is used.`;
}

export default function ClashNotice({ tag, count, time, when = "today", sx }) {
  if (!count || count < 2) return null;
  return (
    <Box
      data-testid="clash-notice"
      sx={{ display: "flex", alignItems: "flex-start", gap: 0.75, color: "text.secondary", fontSize: "0.8125rem", lineHeight: 1.4, overflowWrap: "anywhere", ...sx }}
    >
      <InfoOutlinedIcon aria-hidden="true" sx={{ fontSize: 14, mt: "2px", flexShrink: 0 }} />
      <span>{clashText({ tag, count, time, when })}</span>
    </Box>
  );
}
