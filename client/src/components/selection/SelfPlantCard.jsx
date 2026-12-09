import React from "react";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import SelfChip from "./SelfChip.jsx";

// One kept plant on a phone, with a tick for Mark selfed.
export default function SelfPlantCard({ item, projectId, ticked, onToggle }) {
  const id = `self-${item.plantId}`;
  const repeat = ticked && item.selfedCount > 0;
  return (
    <Paper component="li" variant="outlined" sx={{ borderRadius: 3, p: 1, listStyle: "none", display: "flex", gap: 1, alignItems: "flex-start", minWidth: 0, bgcolor: ticked ? "action.selected" : undefined }}>
      <Checkbox checked={ticked} onChange={() => onToggle(item)} inputProps={{ "aria-label": `Tick ${item.tag}` }} sx={{ width: 44, height: 44, flex: "none" }} />
      <Box component="article" aria-labelledby={`${id}-tag`} sx={{ display: "grid", gap: 0.75, minWidth: 0, flex: 1, py: 0.75 }}>
        <Typography id={`${id}-tag`} component="h3" variant="subtitle1" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{item.tag}</Typography>
        <Box><SelfChip item={item} projectId={projectId} /></Box>
        {repeat && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
            <InfoOutlinedIcon fontSize="inherit" aria-hidden="true" />
            Will be recorded again.
          </Typography>
        )}
      </Box>
    </Paper>
  );
}
