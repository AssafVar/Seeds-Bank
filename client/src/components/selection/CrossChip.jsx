import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Chip from "@mui/material/Chip";
import { alpha } from "@mui/material/styles";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import { crossedChipText } from "../../libs/seeds";

// Whether a kept plant was used as a mother in a cross: icon and text, never
// colour alone. A crossed chip links to that plant's rows in Inventory.
export default function CrossChip({ item, projectId }) {
  const crossed = (item.crossedAsMotherCount ?? 0) > 0;
  const label = crossedChipText(item);
  if (!crossed) {
    return <Chip variant="outlined" size="small" icon={<RadioButtonUncheckedIcon />} label={label} sx={{ maxWidth: "100%", height: 32 }} />;
  }
  return (
    <Chip
      component={RouterLink}
      to={`/app/projects/${encodeURIComponent(projectId)}/inventory?plantId=${encodeURIComponent(item.plantId)}`}
      clickable
      variant="outlined"
      color="primary"
      icon={<SwapHorizIcon />}
      label={label}
      aria-label={`${item.tag}: ${label}. Open in Inventory`}
      sx={{ maxWidth: "100%", height: 44, borderRadius: 22, bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: "text.primary" }}
    />
  );
}
