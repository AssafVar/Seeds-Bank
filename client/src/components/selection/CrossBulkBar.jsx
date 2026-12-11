import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import SwapHorizOutlinedIcon from "@mui/icons-material/SwapHorizOutlined";
import { CROSS_BATCH_MAX } from "../../libs/seeds";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";

// Ticked mothers and the Record crosses button. Sticky on desktop; on a phone it
// sits above the bottom tab bar. Recording waits for a father.
export default function CrossBulkBar({ count, fatherTag, isMobile, onClear, onRecord }) {
  const over = count > CROSS_BATCH_MAX;
  const noFather = !fatherTag;
  return (
    <Paper
      role="region"
      aria-label="Mark crossed actions"
      elevation={isMobile ? 6 : 0}
      variant={isMobile ? "elevation" : "outlined"}
      sx={[
        { p: 1, borderRadius: 3, display: "grid", gap: 1, bgcolor: "background.paper", zIndex: 4 },
        isMobile
          ? { position: "fixed", left: 12, right: 12, bottom: `calc(${BOTTOM_NAV_HEIGHT + 8}px + env(safe-area-inset-bottom))` }
          : { position: "sticky", bottom: 8, mt: 1 },
      ]}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Box sx={{ minWidth: 0, mr: 1 }}>
          <Typography sx={{ fontWeight: 700 }}>{`${count.toLocaleString()} ticked`}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{fatherTag ? `× ${fatherTag}` : "Choose a father"}</Typography>
        </Box>
        <Button onClick={onClear} sx={{ minHeight: 44 }}>Clear</Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" startIcon={<SwapHorizOutlinedIcon />} disabled={over || noFather} aria-describedby={noFather ? "cross-bar-hint" : undefined} onClick={onRecord} sx={{ minHeight: 44 }}>
          Record crosses
        </Button>
      </Box>
      {noFather && <Typography id="cross-bar-hint" variant="body2" color="text.secondary">Choose a father to continue.</Typography>}
      {over && <Typography variant="body2" color="error" role="alert">{`You can cross up to ${CROSS_BATCH_MAX} mothers at a time. Untick ${count - CROSS_BATCH_MAX}.`}</Typography>}
    </Paper>
  );
}
