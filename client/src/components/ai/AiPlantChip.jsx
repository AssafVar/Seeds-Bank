import React from "react";
import Chip from "@mui/material/Chip";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import ScheduleIcon from "@mui/icons-material/Schedule";
import { useAiPlantChip } from "../../hooks/useAiRun";

// "In queue", "AI is looking" or "Suggestions ready" beside a plant in the list, for a plant whose AI run this
// page knows about. Neutral colours: it says where the run is, not whether the suggestions are any good.
export default function AiPlantChip({ plant }) {
  const text = useAiPlantChip(plant.projectId, plant.plantId);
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
