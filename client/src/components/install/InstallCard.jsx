import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import useAuth from "../../hooks/useAuth";
import useInstall from "../../hooks/useInstall";
import useOfflineAvailable from "../../hooks/useOfflineAvailable";
import { focusRing } from "../../styles/offlineStyle";
import InstallSteps from "./InstallSteps";

// The install hint at the top of Home. Phones only; hidden when the app is already installed, when "Not now"
// was tapped in the last 30 days, when nobody is signed in, and when this browser cannot keep offline
// data (installing would not help; the storage warning covers that).
export default function InstallCard() {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const { activeUser } = useAuth() ?? {};
  const { isStandalone, hintHidden, hideHint } = useInstall();
  const { blocked } = useOfflineAvailable();
  if (!phone || !activeUser?.userId || isStandalone || hintHidden || blocked) return null;
  return (
    <Box
      component="section"
      aria-label="Install Seeds-Bank"
      data-testid="install-card"
      sx={{ display: "grid", gap: 1, p: 1.5, mb: 2, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "background.paper", minWidth: 0 }}
    >
      <InstallSteps>
        <Button onClick={hideHint} sx={{ minHeight: 44, minWidth: 44, justifySelf: "start", ...focusRing }}>Not now</Button>
      </InstallSteps>
    </Box>
  );
}
