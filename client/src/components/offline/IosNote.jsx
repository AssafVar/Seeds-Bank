import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import useInstall from "../../hooks/useInstall";
import usePersistenceDenied from "../../hooks/usePersistenceDenied";

// iPhone and iPad (any mode): items waiting to send go out when the app is opened with signal, not in
// the background. Under it, only when the browser refused to keep the data safe, one calm extra line.
// Nothing on other phones. Shown in the sync sheet footer and in the "Use offline" section.
export default function IosNote({ sx }) {
  const { isIos } = useInstall();
  const denied = usePersistenceDenied();
  if (!isIos) return null;
  return (
    <Box data-testid="ios-note" sx={{ display: "grid", gap: 0.5, ...sx }}>
      <Typography sx={{ color: "text.secondary", fontSize: 13, display: "flex", gap: 0.75, alignItems: "flex-start" }}>
        <InfoOutlinedIcon aria-hidden="true" sx={{ fontSize: 16, mt: 0.25 }} />
        On iPhone, items waiting to send go out when you open Seeds-Bank with signal, not in the background.
      </Typography>
      {denied && (
        <Typography sx={{ color: "text.secondary", fontSize: 13, pl: 3 }}>
          Your phone may clear offline data if it runs low on space. Send waiting items often.
        </Typography>
      )}
    </Box>
  );
}
