import React from "react";
import Box from "@mui/material/Box";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ScheduleOutlinedIcon from "@mui/icons-material/ScheduleOutlined";
import { chipText } from "../../libs/syncState";
import { syncChipSx } from "../../styles/offlineStyle";

const ICONS = {
  offline: CloudOffOutlinedIcon,
  signin: LockOutlinedIcon,
  sending: CloudUploadOutlinedIcon,
  attention: ErrorOutlineIcon,
  waiting: ScheduleOutlinedIcon,
  sent: CheckCircleOutlineIcon,
};

// The one chip for everything that waits on this phone. A real button: it opens
// the "On this phone" sheet. On a narrow screen only the icon and a short word
// show; the full sentence stays in the accessible name. It is not a live region
// (the one polite region in the shell announces).
export default function SyncChip({ chip, onOpen }) {
  const Icon = ICONS[chip.kind] ?? CheckCircleOutlineIcon;
  const { label, short, aria } = chipText(chip);
  const borderColor = chip.kind === "attention" ? "error.main" : chip.kind === "signin" ? "primary.main" : "divider";
  const iconColor = chip.kind === "attention" ? "error.main" : chip.kind === "signin" ? "primary.main" : "text.secondary";
  return (
    <Box
      component="button"
      type="button"
      data-testid="sync-chip"
      data-kind={chip.kind}
      aria-label={aria}
      onClick={onOpen}
      sx={[syncChipSx(borderColor), { color: "text.primary", minWidth: 44 }]}
    >
      <Icon sx={{ fontSize: 18, color: iconColor }} aria-hidden="true" />
      <span className="chip-full" aria-hidden="true">
        {label}
      </span>
      <span className="chip-short" aria-hidden="true">
        {short}
      </span>
      {chip.kind === "offline" && chip.attention > 0 && <ErrorOutlineIcon sx={{ fontSize: 18, color: "error.main" }} aria-hidden="true" />}
    </Box>
  );
}
