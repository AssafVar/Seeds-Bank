import React from "react";
import Chip from "@mui/material/Chip";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { useAiPlantChip } from "../../hooks/useAiRun";

// "In queue" or "AI is looking" beside a plant whose AI run this page knows about, and "Suggestions ready" beside
// every plant with suggestions waiting for a decision (the server counts them, so it also shows after a reload). Neutral colours: it says where the run is, not whether the suggestions are any good.
export default function AiPlantChip({ plant }) {
  const text = useAiPlantChip(plant);
  if (!text) return null;
  return (
    <Chip
      size="small"
      variant="outlined"
      icon={text === "Suggestions ready" ? <AutoAwesomeOutlinedIcon /> : <ScheduleIcon />}
      label={text}
      sx={{ maxWidth: "100%", height: "auto", minHeight: 24, "& .MuiChip-label": { whiteSpace: "normal", overflow: "visible" } }}
    />
  );
}
