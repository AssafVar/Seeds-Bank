import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import CompareArrowsIcon from "@mui/icons-material/CompareArrows";
import ContentCutIcon from "@mui/icons-material/ContentCut";
import FactCheckOutlinedIcon from "@mui/icons-material/FactCheckOutlined";
import FilterAltOffIcon from "@mui/icons-material/FilterAltOff";
import GrassOutlinedIcon from "@mui/icons-material/GrassOutlined";
import TuneOutlinedIcon from "@mui/icons-material/TuneOutlined";

const FILTER_TEXT = {
  keep: "You have not kept any plant yet.",
  maybe: "No plant is marked Maybe.",
  discard: "No plant is discarded.",
  undecided: "Every plant has a decision.",
  review: "Nothing to review.",
};

function Panel({ icon: Icon, title, children, actions }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3, display: "grid", gap: 1, justifyItems: "start" }}>
      <Icon color="primary" sx={{ fontSize: 36 }} aria-hidden="true" />
      <Typography component="h2" variant="h5" sx={{ fontWeight: 700 }}>{title}</Typography>
      <Typography color="text.secondary" sx={{ maxWidth: 560 }}>{children}</Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mt: 0.5 }}>{actions}</Box>
    </Paper>
  );
}

const link = (to, state, label, variant = "contained") => (
  <Button variant={variant} component={RouterLink} to={to} state={state} sx={{ minHeight: 44 }}>{label}</Button>
);

// The explanation panels of section 12. `reason` comes from emptyReason().
export function ReasonPanel({ reason, ranking, targetsTo, scoreTo, linesTo, linkState, onSeeCut }) {
  switch (reason) {
    case "no-plants":
      return <Panel icon={GrassOutlinedIcon} title="No plants in this population yet" actions={link(linesTo, undefined, "Back to Lines")}>Add plants to this population, then rank them here.</Panel>;
    case "all-cut":
      return (
        <Panel
          icon={ContentCutIcon}
          title="Every plant was cut"
          actions={
            <>
              <Button variant="contained" onClick={onSeeCut} sx={{ minHeight: 44 }}>See the cut plants</Button>
              {link(targetsTo, linkState, "Edit targets", "text")}
            </>
          }
        >
          {`Your limits remove all ${ranking.plantCount} plants from the ranking. See why, or loosen a limit in your targets.`}
        </Panel>
      );
    case "no-targets":
      return <Panel icon={TuneOutlinedIcon} title="Set your targets first" actions={link(targetsTo, linkState, "Set targets")}>Say what you want from each trait and Seeds-Bank will rank these plants. You can still decide on plants by hand below.</Panel>;
    case "no-measurements":
      return <Panel icon={FactCheckOutlinedIcon} title="No measurements yet" actions={link(scoreTo, linkState, "Score plants")}>Your targets are set, but no plant in this population has a value for them. Score some traits, then come back.</Panel>;
    case "cannot-tell":
      return <Panel icon={CompareArrowsIcon} title="Plants cannot be told apart yet" actions={link(targetsTo, linkState, "Edit targets")}>Every plant has the same value for the traits that count, or the traits that count are missing a direction or wanted value. Check your targets.</Panel>;
    default:
      return null;
  }
}

export function NoCutPanel({ onBack }) {
  return (
    <Panel icon={CheckCircleOutlineIcon} title="No plants were cut" actions={<Button variant="contained" onClick={onBack} sx={{ minHeight: 44 }}>Back to ranked plants</Button>}>
      No plant broke a limit.
    </Panel>
  );
}

export function NoMatchPanel({ show, onShowAll }) {
  return (
    <Panel icon={FilterAltOffIcon} title="No plants match" actions={<Button variant="contained" onClick={onShowAll} sx={{ minHeight: 44 }}>Show all plants</Button>}>
      {FILTER_TEXT[show] ?? "No plant matches this filter."}
    </Panel>
  );
}
