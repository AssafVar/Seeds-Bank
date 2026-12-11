import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import SearchIcon from "@mui/icons-material/Search";
import { fatherUseText } from "../../libs/seeds";

// Step 1 of Mark crossed: the chosen father, or the call to choose one.
export default function FatherCard({ father, onChoose, buttonRef }) {
  if (!father) {
    return (
      <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 3, borderStyle: "dashed", display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Box sx={{ flex: 1, minWidth: 160 }}>
          <Typography variant="caption" color="text.secondary">Step 1</Typography>
          <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700 }}>Choose the father</Typography>
        </Box>
        <Button ref={buttonRef} variant="contained" startIcon={<SearchIcon />} onClick={onChoose} sx={{ minHeight: 44 }}>Choose father</Button>
      </Paper>
    );
  }
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 3, display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
      <Box sx={{ flex: 1, minWidth: 160, display: "grid", gap: 0.25 }}>
        <Typography variant="caption" color="text.secondary">Father</Typography>
        <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700, fontFamily: "monospace", overflowWrap: "anywhere" }}>{father.tag}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{[father.populationName, father.lineName, father.label].filter(Boolean).join(" · ")}</Typography>
        {father.crossedAsFatherCount > 0 && <Box><Chip size="small" variant="outlined" label={fatherUseText(father.crossedAsFatherCount)} /></Box>}
      </Box>
      <Button ref={buttonRef} variant="outlined" onClick={onChoose} aria-label={`Change father ${father.tag}`} sx={{ minHeight: 44 }}>Change</Button>
    </Paper>
  );
}
