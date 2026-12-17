import React from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Typography from "@mui/material/Typography";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import useOfflineData from "../../hooks/useOfflineData";
import { focusRing } from "../../styles/offlineStyle";

// Top of Home: "12 values waiting to send". Only when something waits (or needs
// attention). It is the one place outside scoring that says so; it opens the
// "On this phone" sheet. Another account's items never show here: the store it
// reads is the signed-in user's own.
export default function WaitingCard() {
  const { ready, summary, openSheet } = useOfflineData();
  const n = summary.waiting + summary.attention;
  if (!ready || n === 0) return null;
  const w = summary.waiting;
  let headline;
  if (w > 0) {
    const photosOnly = summary.valuesWaiting === 0;
    const noun = photosOnly ? (w === 1 ? "photo" : "photos") : w === summary.valuesWaiting ? (w === 1 ? "value" : "values") : w === 1 ? "item" : "items";
    headline = `${w} ${noun} waiting to send`;
  } else {
    headline = `${summary.attention} ${summary.attention === 1 ? "item needs" : "items need"} your attention`;
  }
  return (
    <ButtonBase
      onClick={openSheet}
      data-testid="waiting-card"
      sx={{ display: "flex", width: "100%", textAlign: "left", justifyContent: "flex-start", gap: 1.5, p: 1.5, mb: 2, minHeight: 56, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper", color: "text.primary", ...focusRing }}
    >
      <CloudUploadOutlinedIcon aria-hidden="true" sx={{ color: "text.secondary" }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600 }}>
          {headline}
        </Typography>
        {w > 0 && summary.attention > 0 && (
          <Typography sx={{ color: "text.secondary", fontSize: 13 }}>
            {summary.attention} {summary.attention === 1 ? "needs" : "need"} your attention
          </Typography>
        )}
        <Typography sx={{ color: "text.secondary", fontSize: 13 }}>Saved on this phone. Tap to see the list.</Typography>
      </Box>
      <ChevronRightIcon aria-hidden="true" sx={{ color: "text.secondary" }} />
    </ButtonBase>
  );
}
