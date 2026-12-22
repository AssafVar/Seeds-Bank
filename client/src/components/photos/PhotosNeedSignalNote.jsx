import React from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import { focusRing } from "../../styles/offlineStyle";

// Shown in place of "Could not load photos." when the list could not load for want of signal.
// Offline there is no Try again (signal is what is missing); if the status says online but the
// list still failed, one appears so the person can ask again.
export default function PhotosNeedSignalNote({ offline, onRetry, sx }) {
  return (
    <Alert
      severity="info"
      variant="outlined"
      role="note"
      icon={<CloudOffOutlinedIcon fontSize="inherit" />}
      action={
        offline ? undefined : (
          <Button color="inherit" size="small" onClick={onRetry} sx={{ minHeight: 44, whiteSpace: "nowrap", flexShrink: 0, ...focusRing }}>
            Try again
          </Button>
        )
      }
      sx={{ alignItems: "center", ...sx }}
    >
      Photos need signal to load. Photos you take now are saved on this phone.
    </Alert>
  );
}
