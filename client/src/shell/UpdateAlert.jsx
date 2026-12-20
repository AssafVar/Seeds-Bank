import React from "react";
import { useLocation } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import UpdateOutlinedIcon from "@mui/icons-material/UpdateOutlined";
import useOfflineData from "../hooks/useOfflineData";
import useServiceWorkerUpdate from "../hooks/useServiceWorkerUpdate";
import { isScoreSessionPath } from "./scoreRoute";

const TARGET = { minHeight: 44, minWidth: 44 };

// "A new version is ready." Never applied silently, never shown inside a Score
// session, and it does not move focus (the person is mid-task). The unsent
// queue lives in IndexedDB, so a reload loses nothing.
function UpdateAlert() {
  const { status, dismissed, apply, dismiss } = useServiceWorkerUpdate();
  const { pathname } = useLocation();
  const { summary } = useOfflineData();
  const kept = summary.waiting + summary.attention;
  if (status === "idle" || dismissed) return null;
  if (isScoreSessionPath(pathname)) return null;

  const stuck = status === "stuck";
  return (
    <Alert
      severity={stuck ? "warning" : "info"}
      variant="outlined"
      // Polite, not the default assertive role="alert": it must never interrupt.
      role="status"
      icon={<UpdateOutlinedIcon fontSize="inherit" />}
      sx={{ mb: 2, alignItems: "center", "& .MuiAlert-message": { flex: 1 } }}
    >
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
        <Box>
          <span>{stuck ? "Couldn't update. Close Seeds-Bank and open it again." : "A new version is ready."}</span>
          {kept > 0 && (
            <Box sx={{ color: "text.secondary" }}>
              {kept} {kept === 1 ? "item" : "items"} waiting on this phone will stay.
            </Box>
          )}
        </Box>
        {!stuck && (
          <Box sx={{ display: "flex", gap: 1, ml: "auto" }}>
            <Button variant="contained" color="primary" onClick={apply} disabled={status === "applying"} sx={TARGET}>
              Reload
            </Button>
            <Button color="primary" onClick={dismiss} disabled={status === "applying"} sx={TARGET}>
              Later
            </Button>
          </Box>
        )}
      </Box>
    </Alert>
  );
}

export default UpdateAlert;
