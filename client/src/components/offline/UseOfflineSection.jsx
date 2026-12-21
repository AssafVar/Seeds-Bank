import React, { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import { focusRing } from "../../styles/offlineStyle";
import PopulationOfflineCard from "./PopulationOfflineCard";

const PAGE = 20;

// A copy the 30 day sweep removed: said once, in this visit, with a Got it. Waiting
// values were not touched (the sweep never touches them).
export function RemovedNotices({ projectId }) {
  const bundles = useOfflineBundles();
  const mine = bundles.notices.filter((n) => n.projectId === projectId);
  if (mine.length === 0) return null;
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      {mine.map((n) => (
        <Alert
          key={n.key}
          severity="info"
          icon={<InfoOutlinedIcon fontSize="inherit" />}
          action={<Button color="inherit" onClick={() => bundles.dismissNotice(n.key)} sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>Got it</Button>}
          sx={{ alignItems: "center" }}
        >
          {`${n.name} was removed from this phone after 30 days unused. Anything waiting to send was not touched. Make it available offline again when you have signal.`}
        </Alert>
      ))}
    </Box>
  );
}

// "Use offline": one card per population of the project. Not shown when the phone
// cannot keep offline data or the project has no populations.
export default function UseOfflineSection({ projectId, projectName, lines, traitCount }) {
  const bundles = useOfflineBundles();
  const [shown, setShown] = useState(PAGE);
  if (!bundles.available) return null;
  const populations = lines.flatMap((l) => (l.populations ?? []).map((p) => ({ population: p, lineName: l.name })));
  if (populations.length === 0) return null;
  const visible = populations.slice(0, shown);
  const projectPopulations = populations.map(({ population, lineName }) => ({ id: population.id, name: population.name, label: population.label, plantCount: population.plantCount, lineName }));
  return (
    <Box component="section" aria-labelledby="use-offline-title" sx={{ display: "grid", gap: 1.5 }}>
      <Typography id="use-offline-title" component="h2" sx={{ fontWeight: 700, fontSize: "1.0625rem" }}>Use offline</Typography>
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        Make a population available offline before you go out. It is saved on this phone and you can score it with no signal.
      </Typography>
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        Photos you looked at earlier are not saved for offline. Photos you take offline show from this phone until they are sent.
      </Typography>
      <Box component="ul" aria-label="Populations" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "minmax(0,1fr)", md: "repeat(2, minmax(0,1fr))" } }}>
        {visible.map(({ population, lineName }) => (
          <PopulationOfflineCard key={population.id} projectId={projectId} projectName={projectName} lineName={lineName} population={population} traitCount={traitCount} projectPopulations={projectPopulations} />
        ))}
      </Box>
      {populations.length > shown && (
        <Box>
          <Button onClick={() => setShown((n) => n + PAGE)} sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>Show 20 more</Button>
        </Box>
      )}
    </Box>
  );
}
