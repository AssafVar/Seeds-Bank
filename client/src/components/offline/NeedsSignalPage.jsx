import React, { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { focusRing } from "../../styles/offlineStyle";
import { useOfflineUi } from "./OfflineUiProvider";

export const STILL_NO_SIGNAL = "Still no signal.";

const BODIES = {
  generic: "This page loads over the internet. It will load by itself when signal is back.",
  admin: "Admin needs signal. It will load by itself when signal is back.",
  news: "News needs signal.",
  climate: "Climate data needs signal.",
  unreachable: "Seeds-Bank can't be reached right now. Check your signal and try again.",
  project: "Open this project once with signal to use it offline.",
};

// The full-page "Needs signal" (a page that loads its data from the network) or
// "Not ready for offline" (a project route, when nothing was prepared). The
// heading takes focus so a screen reader hears it after navigation. The page
// that was asked for is not mounted, so it fires no failing calls.
export default function NeedsSignalPage({ kind = "generic" }) {
  const { recheck } = useConnectivity();
  const { announce } = useOfflineUi();
  const headingRef = useRef(null);
  const [checking, setChecking] = useState(false);
  const isProject = kind === "project";
  // The browser says it is online but the server does not answer.
  const unreachable = !isProject && typeof navigator !== "undefined" && navigator.onLine !== false;
  const heading = isProject ? "Not ready for offline" : "Needs signal";
  const body = isProject ? BODIES.project : unreachable ? BODIES.unreachable : (BODIES[kind] ?? BODIES.generic);
  useDocumentTitle(`${heading} | Seeds-Bank`);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const tryAgain = async () => {
    if (checking) return;
    setChecking(true);
    const status = await recheck();
    setChecking(false);
    if (status === "offline") {
      headingRef.current?.focus();
      announce(STILL_NO_SIGNAL);
    }
  };

  return (
    <Box
      sx={{
        maxWidth: 420,
        mx: "auto",
        p: 3,
        pt: { xs: "15vh", sm: 3 },
        minHeight: { sm: "60vh" },
        display: "flex",
        flexDirection: "column",
        alignItems: { xs: "stretch", sm: "center" },
        justifyContent: { sm: "center" },
        textAlign: "center",
        gap: 1.5,
      }}
    >
      <CloudOffOutlinedIcon aria-hidden="true" sx={{ fontSize: 48, color: "text.secondary", alignSelf: "center" }} />
      <Typography
        variant="h6"
        component="h2"
        tabIndex={-1}
        ref={headingRef}
        sx={{ fontSize: "1.25rem", fontWeight: 600, outline: "none" }}
      >
        {heading}
      </Typography>
      <Typography color="text.secondary">{body}</Typography>
      <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 1, justifyContent: "center", mt: 1 }}>
        <Button variant="outlined" onClick={tryAgain} aria-busy={checking || undefined} sx={{ minHeight: 44, ...focusRing }}>
          Try again
        </Button>
        {isProject && (
          <Button component={RouterLink} to="/app" sx={{ minHeight: 44, ...focusRing }}>
            Go to Home
          </Button>
        )}
        {isProject && (
          <Button component={RouterLink} to="/app/projects" sx={{ minHeight: 44, ...focusRing }}>
            Back to Projects
          </Button>
        )}
      </Box>
    </Box>
  );
}
