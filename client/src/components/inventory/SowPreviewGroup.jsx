import React from "react";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { pairLabel, parentsText, seedlingsText, tagsText } from "../../libs/sowing";

// One population a sowing would create or join.
export default function SowPreviewGroup({ group, items }) {
  const lots = items.filter((i) => group.lotIds.includes(i.lotId));
  const tags = tagsText(group);
  const joins = group.action === "joins";
  return (
    <Paper component="li" variant="outlined" sx={{ p: 1.5, borderRadius: 2, listStyle: "none", display: "grid", gap: 0.75, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{group.label}</Typography>
        <Chip size="small" variant="outlined" color={joins ? "default" : "primary"} label={joins ? "Adds to an existing population" : "New population"} />
        {group.startsNewLine && <Chip size="small" variant="outlined" label="Starts a new line" />}
      </Box>
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{`Line ${group.lineName} · Generation ${group.generation}`}</Typography>
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
        {`${seedlingsText(group.plantCount)}${tags ? `, tags ${tags}` : ""}${joins && group.existingPlantCount > 0 ? `, added after the ${group.existingPlantCount.toLocaleString()} plants already there` : ""}`}
      </Typography>
      {lots.length > 0 && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{`From: ${parentsText(lots)}`}</Typography>}
      <Box component="ul" aria-label={`Lots sown into ${group.label}`} sx={{ m: 0, pl: 2.5, display: "grid", gap: 0.25 }}>
        {lots.map((i) => (
          <Typography key={i.lotId} component="li" variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {`${pairLabel(i)} · sow ${i.quantity.toLocaleString()} · ${i.remainingAfter.toLocaleString()} left after`}
          </Typography>
        ))}
      </Box>
    </Paper>
  );
}
