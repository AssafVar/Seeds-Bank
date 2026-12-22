import React, { useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import CircularProgress from "@mui/material/CircularProgress";
import Typography from "@mui/material/Typography";
import CloseIcon from "@mui/icons-material/Close";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import ReplayOutlinedIcon from "@mui/icons-material/ReplayOutlined";
import SmartphoneOutlinedIcon from "@mui/icons-material/SmartphoneOutlined";
import { TILE } from "../../styles/photoStyle";

const STATUS_TEXT = {
  preparing: "Preparing",
  ready: "Waiting",
  processing: "Saving",
  queued: "Waiting to upload",
};

function useSecondsLeft(until) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

const actionSx = { width: 44, height: 44, flexDirection: "column", gap: 0, fontSize: 11, lineHeight: 1.1, color: "text.primary", borderRadius: 1, "&:focus-visible": { outline: "2px solid", outlineColor: (t) => t.palette.primary.main, outlineOffset: 1 } };

// A picture that is not saved yet, in the same 96 px footprint as a saved one. The
// local preview shows until the server has the picture. Statuses: preparing, ready
// (waiting its turn), uploading, processing, waiting (to retry), failed, queued (kept on the phone, waiting for
// signal or a sign-in: "Waiting to upload"). A failed tile whose key is phone_full says "Phone is full".
// `size` below the default is the compact tile of the Score session: the spinner and the failure word only; the
// Retry and Remove buttons then live in the alert under the row.
export default function UploadTile({ tile, onRetry, onRemove, size = TILE }) {
  const compact = size < TILE;
  const left = useSecondsLeft(tile.status === "waiting" ? tile.retryAt : null);
  const failed = tile.status === "failed";
  const root = useRef(null);
  // A failed picture may be off to the right of a long strip: bring it into view.
  useEffect(() => {
    if (failed) root.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [failed]);
  let name;
  let caption;
  if (tile.status === "uploading") {
    name = `Uploading photo, ${tile.progress} percent`;
    caption = `Uploading ${tile.progress}%`;
  } else if (tile.status === "waiting") {
    name = "Waiting to retry upload";
    caption = `Retrying in ${left} s`;
  } else if (failed) {
    name = tile.key === "phone_full" ? `${tile.short}. ${tile.retry ? "Retry. " : ""}Remove.` : `Upload failed: ${tile.short}. ${tile.retry ? "Retry. " : ""}Remove.`;
  } else {
    name = { preparing: "Preparing photo", processing: "Saving photo", ready: "Waiting to upload", queued: "Waiting to upload" }[tile.status];
    caption = STATUS_TEXT[tile.status];
  }
  // A picture taken on this phone and kept here until it is sent (offline, signed out, or waiting its turn):
  // marked "On this phone", never styled as an error.
  const onPhone = tile.persisted === true && !failed && (tile.status === "queued" || tile.status === "ready");

  return (
    <Box
      ref={root}
      role="group"
      aria-label={name}
      sx={{
        position: "relative",
        width: size,
        height: size,
        borderRadius: compact ? 2 : 3,
        overflow: "hidden",
        bgcolor: "action.hover",
        border: 2,
        borderStyle: failed ? "dashed" : "solid",
        borderColor: failed ? "error.main" : "divider",
        boxSizing: "border-box",
      }}
    >
      {tile.preview && (
        <Box component="img" src={tile.preview} alt="" sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: failed ? 0.4 : 1 }} />
      )}
      {!failed && (
        <Box sx={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 0.5, bgcolor: (t) => `color-mix(in srgb, ${t.palette.background.paper} 60%, transparent)`, color: "text.primary", textAlign: "center" }}>
          {tile.status === "uploading" ? (
            <CircularProgress variant="determinate" value={tile.progress} size={compact ? 22 : 28} aria-hidden="true" />
          ) : (
            tile.status !== "waiting" && tile.status !== "ready" && tile.status !== "queued" && <CircularProgress size={compact ? 22 : 28} aria-hidden="true" />
          )}
          {!compact && <Typography aria-hidden="true" sx={{ fontSize: 11, fontWeight: 600, px: 0.5 }}>{caption}</Typography>}
        </Box>
      )}
      {onPhone && (
        <Box
          role="img"
          aria-label="Photo saved on this phone, not yet sent"
          data-testid="on-phone-marker"
          sx={{ position: "absolute", left: 2, bottom: 2, display: "flex", alignItems: "center", gap: 0.25, px: 0.5, minHeight: 16, borderRadius: 1, bgcolor: "background.paper", color: "text.secondary", fontSize: 12, fontWeight: 600, lineHeight: 1.2 }}
        >
          <SmartphoneOutlinedIcon aria-hidden="true" sx={{ fontSize: 12 }} />
          {!compact && <span aria-hidden="true">On this phone</span>}
        </Box>
      )}
      {failed && (
        <Box sx={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: compact ? "center" : "space-between", py: 0.25 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, px: 0.5, color: "text.primary", bgcolor: "background.paper", borderRadius: 1, mt: 0.25 }}>
            <ErrorOutlineIcon sx={{ fontSize: compact ? 22 : 14, color: "error.main" }} aria-hidden="true" />
            {!compact && <Typography aria-hidden="true" sx={{ fontSize: 11, fontWeight: 700, lineHeight: 1.2 }} noWrap>{tile.short}</Typography>}
          </Box>
          {!compact && <Box sx={{ display: "flex", gap: 0.25, bgcolor: "background.paper", borderRadius: 1 }}>
            {tile.retry && (
              <ButtonBase aria-label="Retry upload" onClick={() => onRetry(tile.id)} sx={actionSx}>
                <ReplayOutlinedIcon sx={{ fontSize: 18 }} aria-hidden="true" />
                Retry
              </ButtonBase>
            )}
            <ButtonBase aria-label="Remove failed photo" onClick={() => onRemove(tile.id)} sx={actionSx}>
              <CloseIcon sx={{ fontSize: 18 }} aria-hidden="true" />
              Remove
            </ButtonBase>
          </Box>}
        </Box>
      )}
    </Box>
  );
}
