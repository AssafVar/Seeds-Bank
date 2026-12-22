import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import AddBoxOutlinedIcon from "@mui/icons-material/AddBoxOutlined";
import IosShareOutlinedIcon from "@mui/icons-material/IosShareOutlined";
import useInstall from "../../hooks/useInstall";
import { focusRing } from "../../styles/offlineStyle";

// What to say about installing, for the phone this is: Android with the browser's prompt (an Install
// button), Android without it (the browser menu), iPhone Safari (three steps). Nothing when the app is
// already installed. Used by the Home card and by the "Use offline" section.
// `onInstalled` runs after the prompt was accepted; `children` are extra buttons (Not now).
export default function InstallSteps({ children = null }) {
  const { canInstall, install, isStandalone, isIos } = useInstall();
  if (isStandalone) return null;
  if (isIos) {
    return (
      <>
        <Typography>Add Seeds-Bank to your Home Screen to use it offline.</Typography>
        <Box component="ol" sx={{ m: 0, pl: 0, listStyle: "none", display: "grid", gap: 0.75 }}>
          <Step icon={<IosShareOutlinedIcon aria-hidden="true" sx={{ fontSize: 20 }} />} n={1} text="Tap Share." />
          <Step icon={<AddBoxOutlinedIcon aria-hidden="true" sx={{ fontSize: 20 }} />} n={2} text="Tap Add to Home Screen." />
          <Step n={3} text="Open Seeds-Bank from the new icon, then prepare your projects there." />
        </Box>
        {children}
      </>
    );
  }
  if (canInstall) {
    return (
      <>
        <Typography>Install Seeds-Bank to use it in the field.</Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
          <Button variant="contained" onClick={install} sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>Install</Button>
          {children}
        </Box>
      </>
    );
  }
  return (
    <>
      <Typography>Open the browser menu, then tap Install app.</Typography>
      {children}
    </>
  );
}

function Step({ icon = null, n, text }) {
  return (
    <Box component="li" sx={{ display: "flex", gap: 1, alignItems: "center", color: "text.primary" }}>
      <Box component="span" sx={{ width: 20, display: "inline-flex", justifyContent: "center", color: "text.secondary" }}>{icon}</Box>
      <Typography component="span">{`${n}. ${text}`}</Typography>
    </Box>
  );
}
