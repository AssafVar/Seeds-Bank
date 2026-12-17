import React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import useOfflineData from "../../hooks/useOfflineData";
import { focusRing } from "../../styles/offlineStyle";
import { isScoreSessionPath } from "../../shell/scoreRoute";
import NeedsSignalButton from "./NeedsSignalButton";

// "Sign in to send your N waiting items." At the top of the page while the login
// has run out and something waits. Never inside a Score session (the chip is
// there; the sheet asks before leaving). No live-region role: the one polite region announces it.
// The queue is untouched; this only leads to the normal sign-in page.
export default function SignInToSendBanner() {
  const { needsSignIn, summary, offline, ready } = useOfflineData();
  const location = useLocation();
  const { pathname } = location;
  const navigate = useNavigate();
  const n = summary.waiting + summary.attention;
  if (!ready || !needsSignIn || n === 0 || isScoreSessionPath(pathname)) return null;

  const items = n === 1 ? "item" : "items";
  return (
    <Alert
      severity="warning"
      variant="outlined"
      role="region"
      aria-label="Sign in to send"
      data-testid="sign-in-banner"
      icon={<LockOutlinedIcon fontSize="inherit" />}
      sx={{ mb: 2, alignItems: "center", "& .MuiAlert-message": { flex: 1 } }}
    >
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
        <Box>
          <Typography>{offline ? `Sign in with signal to send your ${n} waiting ${items}.` : `Sign in to send your ${n} waiting ${items}.`}</Typography>
          <Typography sx={{ color: "text.secondary" }}>You can keep scoring. Nothing is lost.</Typography>
        </Box>
        <NeedsSignalButton variant="contained" onClick={() => navigate("/signin", { state: { from: location } })} needsSignalMessage="Needs signal. Sign in when you have signal." sx={{ minHeight: 44, minWidth: 44, ml: "auto", ...focusRing }}>
          Sign in
        </NeedsSignalButton>
      </Box>
    </Alert>
  );
}
