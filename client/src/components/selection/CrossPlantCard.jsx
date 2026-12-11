import React from "react";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import CrossChip from "./CrossChip.jsx";
import SelfChip from "./SelfChip.jsx";

// Extra captions under the crossing chip, shared by the phone card and the table.
export function CrossNotes({ item, repeat }) {
  const asFather = item.crossedAsFatherCount ?? 0;
  return (
    <>
      {asFather > 0 && (
        <Typography variant="caption" color="text.secondary">{`Also used as father ${asFather === 1 ? "1 time" : `${asFather} times`}`}</Typography>
      )}
      {repeat && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
          <InfoOutlinedIcon fontSize="inherit" aria-hidden="true" />
          Will be recorded again.
        </Typography>
      )}
    </>
  );
}

// One kept plant on a phone, with a tick for Mark crossed. The father's own row is
// disabled and says why.
export default function CrossPlantCard({ item, projectId, ticked, isFather, repeat, onToggle }) {
  const id = `cross-${item.plantId}`;
  return (
    <Paper component="li" variant="outlined" sx={{ borderRadius: 3, p: 1, listStyle: "none", display: "flex", gap: 1, alignItems: "flex-start", minWidth: 0, bgcolor: ticked ? "action.selected" : undefined }}>
      <Checkbox checked={ticked} disabled={isFather} onChange={() => onToggle(item)} inputProps={{ "aria-label": `Tick ${item.tag}` }} sx={{ width: 44, height: 44, flex: "none" }} />
      <Box component="article" aria-labelledby={`${id}-tag`} sx={{ display: "grid", gap: 0.75, minWidth: 0, flex: 1, py: 0.75 }}>
        <Typography id={`${id}-tag`} component="h3" variant="subtitle1" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{item.tag}</Typography>
        {isFather && <Box><Chip size="small" color="primary" label="This is the father" /></Box>}
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
          <CrossChip item={item} projectId={projectId} />
          {item.selfedCount > 0 && <SelfChip item={item} projectId={projectId} />}
        </Box>
        <CrossNotes item={item} repeat={repeat && ticked} />
      </Box>
    </Paper>
  );
}
