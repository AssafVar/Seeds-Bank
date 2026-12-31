import React, { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import CloseIcon from "@mui/icons-material/Close";
import DnsOutlinedIcon from "@mui/icons-material/DnsOutlined";
import ToggleOffOutlinedIcon from "@mui/icons-material/ToggleOffOutlined";
import UploadOutlinedIcon from "@mui/icons-material/UploadOutlined";
import VisibilityOffOutlinedIcon from "@mui/icons-material/VisibilityOffOutlined";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import { CONNECTION_NEEDED, NOTICE_CHANGED_MESSAGE, NOTICE_UNKNOWN_MESSAGE, getConsentNotice } from "../../libs/aiNotice";
import { focusRing } from "../../styles/offlineStyle";

const ICONS = { upload: UploadOutlinedIcon, server: DnsOutlinedIcon, hidden: VisibilityOffOutlinedIcon, control: ToggleOffOutlinedIcon };
const TITLE_ID = "ai-consent-title";

// The one-time notice before the AI looks at photos. `status` is the server's AI status: the wording comes
// from status.requiredVersion. Declining ("Not now" or Close) calls onClose and sends nothing. Agreeing calls
// onAgree() (useAiStatus().setConsent(true)) and, when it answers { ok: true }, onAgreed().
// When the server says the notice changed (versionChanged) the sheet stays open with the new wording and a
// plain line saying so; the person has to press Agree again.
export default function AiConsentSheet({ open, status, onAgree, onAgreed, onClose }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const { status: connection } = useConnectivity();
  const offline = connection === "offline";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const version = status?.requiredVersion;
  const notice = getConsentNotice(version);

  // A new notice version arrived: the person must read it again, whatever they had seen before.
  useEffect(() => {
    if (!open) {
      setError("");
      setChanged(false);
    }
  }, [open]);

  const agree = async () => {
    if (busy || offline || !notice) return;
    setBusy(true);
    setError("");
    setChanged(false);
    const result = await onAgree();
    setBusy(false);
    if (result?.ok) onAgreed?.();
    else if (result?.versionChanged) setChanged(true);
    else setError(result?.message || "Could not switch AI help on. Try again.");
  };

  return (
    <Drawer
      open={open}
      anchor={isPhone ? "bottom" : "right"}
      onClose={busy ? undefined : onClose}
      PaperProps={{
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": TITLE_ID,
        sx: { display: "flex", flexDirection: "column", ...(isPhone ? { maxHeight: "92%", borderTopLeftRadius: 16, borderTopRightRadius: 16 } : { width: 440, maxWidth: "100vw" }) },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", px: 2, py: 1, borderBottom: 1, borderColor: "divider" }}>
        <Typography id={TITLE_ID} variant="h6" component="h2" sx={{ flex: 1 }}>
          {notice?.title ?? "AI help"}
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} disabled={busy} sx={{ width: 44, height: 44, ...focusRing }}>
          <CloseIcon />
        </IconButton>
      </Box>

      <Box sx={{ flex: 1, overflowY: "auto", p: 2, display: "grid", gap: 2, alignContent: "start" }}>
        {changed && <Alert severity="info" role="alert">{NOTICE_CHANGED_MESSAGE}</Alert>}
        {error && <Alert severity="error" role="alert">{error}</Alert>}
        {notice ? (
          notice.points.map((p) => {
            const Icon = ICONS[p.icon];
            return (
              <Box key={p.heading} sx={{ display: "flex", gap: 1.5, alignItems: "flex-start" }}>
                <Icon aria-hidden="true" sx={{ color: "text.secondary", mt: 0.25 }} />
                <Box>
                  <Typography component="h3" sx={{ fontWeight: 700, fontSize: "1rem" }}>{p.heading}</Typography>
                  <Typography color="text.secondary">{p.text}</Typography>
                </Box>
              </Box>
            );
          })
        ) : (
          <Alert severity="warning" role="alert">{NOTICE_UNKNOWN_MESSAGE}</Alert>
        )}
      </Box>

      <Box sx={{ display: "flex", justifyContent: "flex-end", alignItems: "center", flexWrap: "wrap", gap: 1, p: 2, borderTop: 1, borderColor: "divider" }}>
        {offline && (
          <Typography id="ai-consent-offline" variant="caption" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5, flexBasis: "100%", justifyContent: "flex-end" }}>
            <CloudOffOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
            {CONNECTION_NEEDED}
          </Typography>
        )}
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44, ...focusRing }}>Not now</Button>
        <Button
          variant="contained"
          onClick={agree}
          disabled={busy || !notice}
          aria-disabled={offline ? "true" : undefined}
          aria-describedby={offline ? "ai-consent-offline" : undefined}
          sx={{ minHeight: 44, ...(offline ? { opacity: 0.6 } : {}), ...focusRing }}
        >
          {busy ? "Saving…" : "Agree and continue"}
        </Button>
      </Box>
    </Drawer>
  );
}
