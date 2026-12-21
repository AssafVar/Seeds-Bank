import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import DownloadForOfflineOutlinedIcon from "@mui/icons-material/DownloadForOfflineOutlined";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import useOfflineAvailable from "../../hooks/useOfflineAvailable";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import { displayName, readyInfo } from "../../libs/offlineBundles";
import { focusRing } from "../../styles/offlineStyle";
import StatusSlot from "../offline/StatusSlot";

// Home with no signal (or with a login that has run out): no project data to
// load, only what is on this phone. One card per prepared population, the one
// used last first, each with a full-width Score button. It makes no network call.
export default function OfflineHome() {
  const bundles = useOfflineBundles();
  const { available, reason } = useOfflineAvailable();
  const { status } = useConnectivity();
  const checking = !bundles.loaded && !available && !reason;
  const now = Date.now();
  const usedAt = (b) => {
    const t = Date.parse(b.lastUsedAt);
    return Number.isFinite(t) ? t : Date.parse(b.savedAt) || 0;
  };
  const sorted = [...bundles.list].sort((a, b) => usedAt(b) - usedAt(a));

  let content;
  if (checking || (available && !bundles.loaded)) {
    content = (
      <Box role="status" aria-label="Loading" sx={{ display: "grid", gap: 1.5 }}>
        <Skeleton variant="rounded" height={120} />
      </Box>
    );
  } else if (sorted.length === 0) {
    content = (
      <Box sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 3, textAlign: "center", display: "grid", gap: 1, justifyItems: "center" }}>
        <DownloadForOfflineOutlinedIcon aria-hidden="true" sx={{ fontSize: 40, color: "text.secondary" }} />
        <Typography component="h2" sx={{ fontWeight: 700, fontSize: "1.0625rem" }}>Nothing is ready offline yet</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          With signal, open Score setup and choose Make available offline for the populations you will score. Your waiting values still send when you are back online.
        </Typography>
      </Box>
    );
  } else {
    content = (
      <Box component="section" aria-labelledby="ready-offline-title" sx={{ display: "grid", gap: 1 }}>
        <Typography id="ready-offline-title" component="h2" sx={{ fontWeight: 700, fontSize: "1.0625rem" }}>Ready offline</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>Saved on this phone.</Typography>
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "minmax(0,1fr)", md: "repeat(2, minmax(0,1fr))" } }}>
          {sorted.map((b) => {
            const name = displayName(b);
            const info = readyInfo(b, { now, online: status !== "offline" });
            const plants = b.summary?.plantCount ?? 0;
            const traits = b.summary?.traitCount ?? 0;
            const where = [b.summary?.projectName, b.summary?.lineName].filter(Boolean).join(", ");
            return (
              <Box key={`${b.projectId}:${b.populationId}`} component="li" sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2, display: "grid", gap: 0.75, minWidth: 0, bgcolor: "background.paper" }}>
                <Typography component="h3" noWrap title={name} sx={{ fontWeight: 700, fontSize: "1rem" }}>{name}</Typography>
                {where && <Typography variant="body2" noWrap title={where} sx={{ color: "text.secondary" }}>{where}</Typography>}
                <Typography variant="body2" sx={{ color: "text.secondary" }}>{`${plants} ${plants === 1 ? "plant" : "plants"}, ${traits} ${traits === 1 ? "trait" : "traits"}`}</Typography>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>{info.saved}</Typography>
                {info.expiring && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                    <ScheduleOutlinedIcon aria-hidden="true" sx={{ fontSize: 16, color: "text.secondary" }} />
                    <Typography variant="body2">{`Will be removed from this phone on ${info.removeOn} if not used.`}</Typography>
                  </Box>
                )}
                <Button
                  component={RouterLink}
                  to={`/app/projects/${encodeURIComponent(b.projectId)}/score?population=${encodeURIComponent(b.populationId)}`}
                  state={{ from: "/app" }}
                  variant="contained"
                  fullWidth
                  startIcon={<PlayArrowIcon />}
                  aria-label={`Score ${name}`}
                  sx={{ minHeight: 48, mt: 0.5, ...focusRing }}
                >
                  Score
                </Button>
              </Box>
            );
          })}
        </Box>
      </Box>
    );
  }

  return (
    <Box sx={{ display: "grid", gap: 2 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <Typography component="h1" variant="h5" sx={{ flex: 1, minWidth: 0, fontWeight: 700 }}>Home</Typography>
        <StatusSlot />
      </Box>
      {content}
    </Box>
  );
}
