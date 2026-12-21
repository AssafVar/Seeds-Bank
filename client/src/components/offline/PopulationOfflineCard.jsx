import React, { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import DownloadForOfflineOutlinedIcon from "@mui/icons-material/DownloadForOfflineOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import { bundleKey, readyInfo } from "../../libs/offlineBundles";
import { focusRing } from "../../styles/offlineStyle";
import NeedsSignalButton from "./NeedsSignalButton";
import RemoveBundleDialog from "./RemoveBundleDialog";
import StorageFullAlert from "./StorageFullAlert";

const rowSx = { display: "flex", alignItems: "center", gap: 0.75, color: "text.secondary" };

// One population of the project, as "Use offline" shows it: what is on this phone
// for it and the one action that fits (Make available offline, Cancel, Update,
// Remove from phone). `bundles` state comes from the signed-in user's own store.
//   population  { id, name, label, plantCount }      lineName, projectName for the saved copy
//   traitCount  live traits in the project (shown before a copy exists)
export default function PopulationOfflineCard({ projectId, projectName, lineName, population, traitCount = 0, projectPopulations = [] }) {
  const bundles = useOfflineBundles();
  const { status } = useConnectivity();
  const online = status !== "offline";
  const name = population.name || population.label || `Population ${population.id}`;
  const key = bundleKey(projectId, population.id);
  const job = bundles.jobs[key];
  const entry = bundles.find(projectId, population.id);
  const titleRef = useRef(null);
  const cancelRef = useRef(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const wasPreparing = useRef(false);
  const preparing = job?.status === "preparing";

  // Focus: Make available offline becomes Cancel (focus follows it); when it is done the card title
  // takes focus so the reader hears "Ready offline" next (never the destructive button).
  useEffect(() => {
    if (preparing) {
      wasPreparing.current = true;
      cancelRef.current?.focus();
    } else if (wasPreparing.current) {
      wasPreparing.current = false;
      titleRef.current?.focus();
    }
  }, [preparing]);

  const prepare = () => bundles.prepare({ projectId, populationId: population.id, names: { populationName: name, lineName, projectName, populations: projectPopulations } });
  const noPlants = !(population.plantCount > 0);
  const plantCount = entry?.summary?.plantCount ?? population.plantCount ?? 0;
  const traits = entry?.summary?.traitCount ?? traitCount;
  const plantsText = `${plantCount} ${plantCount === 1 ? "plant" : "plants"}, ${traits} ${traits === 1 ? "trait" : "traits"}`;
  const info = entry ? readyInfo(entry, { online }) : null;

  let body;
  if (preparing) {
    const total = job.total || population.plantCount || 0;
    const pct = total > 0 ? Math.min(100, Math.floor((job.done / total) * 10) * 10) : 0;
    body = (
      <>
        <Typography>{`Preparing ${name}...`}</Typography>
        <LinearProgress variant="determinate" value={pct} aria-label="Preparing progress" aria-valuenow={pct} sx={{ height: 8, borderRadius: 4 }} />
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{`${Math.round((pct / 100) * total)} of ${total} plants`}</Typography>
        <Box sx={rowSx}>
          <InfoOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} />
          <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 600 }}>Keep the app open until this finishes.</Typography>
        </Box>
        <Box>
          <Button ref={cancelRef} onClick={() => bundles.cancel(projectId, population.id)} sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>Cancel</Button>
        </Box>
      </>
    );
  } else if (entry) {
    body = (
      <>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
          <CheckCircleOutlineIcon aria-hidden="true" sx={{ color: "primary.main" }} />
          <Typography sx={{ fontWeight: 700 }}>Ready offline</Typography>
        </Box>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{info.saved}</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>Removed from this phone after 30 days unused.</Typography>
        {info.expiring && (
          <Box sx={rowSx}>
            <ScheduleOutlinedIcon aria-hidden="true" sx={{ fontSize: 16 }} />
            <Typography variant="body2" sx={{ color: "text.primary" }}>{`Will be removed from this phone on ${info.removeOn} if not used.`}</Typography>
          </Box>
        )}
        {info.stale && <Typography variant="body2" sx={{ color: "text.secondary" }}>{`This copy is ${info.age} days old. Update it before you go out.`}</Typography>}
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
          <NeedsSignalButton
            variant={info.stale ? "contained" : "outlined"}
            onClick={prepare}
            needsSignalMessage="Needs signal. Nothing was prepared."
            sx={{ minHeight: 44, minWidth: 44, ...focusRing }}
          >
            Update
          </NeedsSignalButton>
          <Button onClick={() => setConfirmRemove(true)} aria-label={`Remove ${name} from phone`} sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>
            Remove from phone
          </Button>
        </Box>
      </>
    );
  } else {
    body = (
      <>
        <Box sx={rowSx}>
          <DownloadForOfflineOutlinedIcon aria-hidden="true" sx={{ fontSize: 20 }} />
          <Typography>Not available offline</Typography>
        </Box>
        {noPlants ? (
          <Box>
            <Button variant="outlined" aria-disabled="true" aria-describedby={`${key}-noplants`} sx={{ minHeight: 44, cursor: "default", ...focusRing }}>
              Make available offline
            </Button>
            <Typography id={`${key}-noplants`} variant="caption" sx={{ display: "block", color: "text.secondary", mt: 0.5 }}>No plants yet</Typography>
          </Box>
        ) : (
          <Box sx={{ display: "flex", flexWrap: "wrap" }}>
            <NeedsSignalButton variant="outlined" onClick={prepare} needsSignalMessage="Needs signal. Nothing was prepared." sx={{ minHeight: 44, ...focusRing }}>
              Make available offline
            </NeedsSignalButton>
          </Box>
        )}
      </>
    );
  }

  let problem = null;
  if (job?.status === "failed") {
    if (job.kind === "nospace") {
      problem = <StorageFullAlert variant="prepare" onRetry={prepare} />;
    } else if (job.kind === "noaccess") {
      problem = <Alert severity="error">You do not have access to this project.</Alert>;
    } else {
      problem = (
        <Alert severity="error" role="alert" action={<Button color="inherit" onClick={prepare} sx={{ minHeight: 44, ...focusRing }}>Try again</Button>}>
          {`Could not prepare ${name}. Nothing was saved on this phone.`}
        </Alert>
      );
    }
  }

  return (
    <Box
      component="li"
      aria-label={name}
      sx={{ listStyle: "none", border: 1, borderColor: "divider", borderRadius: 2, p: 2, display: "grid", gap: 1, minWidth: 0, bgcolor: "background.paper", alignContent: "start" }}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography ref={titleRef} component="h3" tabIndex={-1} noWrap title={name} sx={{ fontWeight: 700, fontSize: "1rem", outline: "none", ...focusRing }}>
          {name}
        </Typography>
        <Typography variant="body2" sx={{ color: "text.secondary" }}>{plantsText}</Typography>
      </Box>
      {body}
      {problem}
      {confirmRemove && (
        <RemoveBundleDialog
          name={name}
          onKeep={() => setConfirmRemove(false)}
          onRemove={async () => {
            setConfirmRemove(false);
            await bundles.remove(projectId, population.id);
            titleRef.current?.focus();
          }}
        />
      )}
    </Box>
  );
}
