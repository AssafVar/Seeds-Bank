import React from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";

const chipSx = {
  display: "inline-flex",
  alignItems: "center",
  gap: 0.5,
  px: 1.25,
  minHeight: 32,
  borderRadius: 4,
  border: 1,
  fontSize: "0.8125rem",
  fontWeight: 600,
  flexShrink: 0,
  whiteSpace: "nowrap",
};
// Under 360 px only the icon and a short form show ("2", "1 failed"); the full words stay in the accessible name.
const NARROW = "@media (max-width: 359.95px)";
const wordSx = { [NARROW]: { display: "none" } };
const shortSx = { display: "none", [NARROW]: { display: "inline" } };

// The session header's note that pictures from other plants are still on their way: "Sending 2", or,
// when any failed, a button "1 photo failed" that jumps to the first failed plant. Nothing when all
// are saved. PR 7 replaces it with the real sync chip in the same slot.
export default function PhotoUploadChip({ sending, failed, onJump }) {
  if (failed > 0) {
    const text = `${failed} ${failed === 1 ? "photo" : "photos"} failed`;
    return (
      <ButtonBase
        onClick={onJump}
        aria-label={text}
        sx={{ ...chipSx, minHeight: 44, color: "error.main", borderColor: "error.main", "&:focus-visible": { outline: "2px solid", outlineColor: (t) => t.palette.primary.main, outlineOffset: 2 } }}
      >
        <ErrorOutlineIcon sx={{ fontSize: 18 }} aria-hidden="true" />
        <Box component="span" aria-hidden="true" sx={wordSx}>{text}</Box>
        <Box component="span" aria-hidden="true" sx={shortSx}>{`${failed} failed`}</Box>
      </ButtonBase>
    );
  }
  if (sending > 0) {
    return (
      <Box role="status" aria-label={`Sending ${sending}`} sx={{ ...chipSx, borderColor: "divider", color: "text.primary" }}>
        <CloudUploadOutlinedIcon sx={{ fontSize: 18 }} aria-hidden="true" />
        <Box component="span" aria-hidden="true" sx={wordSx}>{`Sending ${sending}`}</Box>
        <Box component="span" aria-hidden="true" sx={shortSx}>{sending}</Box>
      </Box>
    );
  }
  return null;
}
