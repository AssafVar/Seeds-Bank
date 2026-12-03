import React, { useState } from "react";
import IconButton from "@mui/material/IconButton";
import Popover from "@mui/material/Popover";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";

// The "How the score works" popover beside the score column header or the first card.
export default function ScoreInfoButton() {
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <IconButton aria-label="How the score works" aria-haspopup="dialog" aria-expanded={Boolean(anchor)} onClick={(e) => setAnchor(e.currentTarget)} sx={{ width: 44, height: 44 }}>
        <InfoOutlinedIcon fontSize="small" />
      </IconButton>
      <Popover open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: "bottom", horizontal: "left" }}>
        <div role="dialog" aria-label="How the score works" style={{ maxWidth: 320, padding: 16 }}>
          <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>How the score works</Typography>
          <Typography variant="body2" sx={{ mb: 1 }}>
            Each trait is scaled from the weakest plant in this population (0) to the best (100). The score mixes the traits by how much each counts. Scores compare plants in this population only, and shift when plants or measurements are added.
          </Typography>
          <Typography variant="body2">
            A plant with no value for a trait that counts is ranked on what it has and listed below complete plants with the same score.
          </Typography>
        </div>
      </Popover>
    </>
  );
}
