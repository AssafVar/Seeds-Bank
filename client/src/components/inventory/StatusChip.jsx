import React from "react";
import Chip from "@mui/material/Chip";
import { alpha } from "@mui/material/styles";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import EcoIcon from "@mui/icons-material/Eco";
import EditNoteOutlinedIcon from "@mui/icons-material/EditNoteOutlined";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import { seedStatusMeta } from "../../libs/seeds";

const ICONS = { event: EventOutlinedIcon, count: EditNoteOutlinedIcon, seed: EcoIcon, done: CheckCircleOutlineIcon };
const TONES = { event: "text", count: "secondary", seed: "primary", done: "text" };

// Icon and text, never colour alone. The tint is 8 percent of a theme colour
// behind the theme's own text colour.
export default function StatusChip({ status }) {
  const meta = seedStatusMeta(status);
  const Icon = ICONS[meta.icon];
  const tone = TONES[meta.icon];
  return (
    <Chip
      size="small"
      variant="outlined"
      icon={<Icon />}
      label={meta.label}
      sx={(t) => ({
        color: "text.primary",
        flex: "none",
        ...(tone !== "text" && { bgcolor: alpha(t.palette[tone].main, 0.08), borderColor: t.palette[tone].main, "& .MuiChip-icon": { color: t.palette[tone].main } }),
      })}
    />
  );
}
