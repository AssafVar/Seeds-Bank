import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import SpaOutlinedIcon from "@mui/icons-material/SpaOutlined";
import { SELF_BATCH_MAX } from "../../libs/seeds";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";

// Ticked count and the Mark selfed button. Sticky on desktop; on a phone it sits
// above the bottom tab bar.
export default function SelfBulkBar({ count, isMobile, onClear, onMark }) {
  const over = count > SELF_BATCH_MAX;
  return (
    <Paper
      role="region"
      aria-label="Mark selfed actions"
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
        <Typography sx={{ fontWeight: 700, mr: 1 }}>{`${count.toLocaleString()} ticked`}</Typography>
        <Button onClick={onClear} sx={{ minHeight: 44 }}>Clear selection</Button>
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" startIcon={<SpaOutlinedIcon />} disabled={over} onClick={onMark} sx={{ minHeight: 44 }}>Mark selfed</Button>
      </Box>
      {over && <Typography variant="body2" color="error" role="alert">{`You can mark up to ${SELF_BATCH_MAX} plants at a time. Untick ${count - SELF_BATCH_MAX}.`}</Typography>}
    </Paper>
  );
}
