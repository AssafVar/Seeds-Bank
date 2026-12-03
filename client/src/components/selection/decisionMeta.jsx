import React from "react";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import HighlightOffIcon from "@mui/icons-material/HighlightOff";

export const DECISION_ICONS = {
  keep: <CheckCircleOutlineIcon fontSize="small" />,
  maybe: <HelpOutlineIcon fontSize="small" />,
  discard: <HighlightOffIcon fontSize="small" />,
};
