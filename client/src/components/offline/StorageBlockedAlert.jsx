import React from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import useOfflineAvailable from "../../hooks/useOfflineAvailable";
import { focusRing } from "../../styles/offlineStyle";

// Shown on screens that would work offline when this browser cannot keep data
// (a private window, site data blocked). Not an error: the app still works
// with signal. "Got it" hides it for the rest of this visit.
export default function StorageBlockedAlert({ sx }) {
  const { blocked, warningDismissed, dismissWarning } = useOfflineAvailable();
  if (!blocked || warningDismissed) return null;
  return (
    <Alert
      severity="warning"
      sx={{ alignItems: "center", ...sx }}
      action={
        <Button color="inherit" onClick={dismissWarning} sx={{ minHeight: 44, ...focusRing }}>
          Got it
        </Button>
      }
    >
      <div>This browser can't keep data for offline use.</div>
      <div>Scoring still works with signal. To use it offline, open Seeds-Bank in a normal (not private) window.</div>
    </Alert>
  );
}
