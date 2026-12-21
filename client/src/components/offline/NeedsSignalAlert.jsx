import React from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import { focusRing } from "../../styles/offlineStyle";

// The inline form of "Needs signal": a compact Alert in place of one part of a
// page that needs the network, while the rest of the page keeps working. Not
// role="alert" (it is not urgent); the live region announces the change.
// `what` names what will work again, e.g. "News" or "Climate data".
// `onRetry` also runs after the signal check (to load that part again).
export default function NeedsSignalAlert({ what, onRetry, sx }) {
  const { recheck } = useConnectivity();
  return (
    <Alert
      severity="info"
      variant="outlined"
      role="note"
      icon={<CloudOffOutlinedIcon fontSize="inherit" />}
      action={
        <Button
          color="inherit"
          size="small"
          onClick={async () => {
            await recheck();
            onRetry?.();
          }}
          sx={{ minHeight: 44, whiteSpace: "nowrap", flexShrink: 0, ...focusRing }}
        >
          Try again
        </Button>
      }
      sx={{ alignItems: "center", ...sx }}
    >
      {`Needs signal. ${what} will work again when you are back online.`}
    </Alert>
  );
}
