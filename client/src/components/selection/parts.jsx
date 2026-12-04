import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import ContentCutIcon from "@mui/icons-material/ContentCut";
import UpdateIcon from "@mui/icons-material/Update";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { cutReasonText, decisionDate, decisionLabel, missingText } from "../../libs/selection";
import { decisionTone } from "../../styles/selectionStyle";
import { DECISION_ICONS } from "./decisionMeta.jsx";

export function MissingChip({ missing }) {
  const text = missingText(missing);
  if (!text) return null;
  return (
    <Chip
      size="small"
      icon={<WarningAmberIcon />}
      label={text}
      sx={(theme) => ({ bgcolor: `color-mix(in srgb, ${theme.palette.warning.main} 22%, ${theme.palette.background.paper})`, color: "text.primary", maxWidth: "100%" })}
    />
  );
}

export function DecisionChip({ decision }) {
  if (!decision) return null;
  return (
    <Chip
      size="small"
      icon={DECISION_ICONS[decision.decision]}
      label={decisionLabel(decision.decision)}
      sx={(theme) => {
        const tone = decisionTone(theme, decision.decision);
        return { bgcolor: tone.bg, color: tone.fg, fontWeight: 700, "& .MuiChip-icon": { color: "inherit" } };
      }}
    />
  );
}

export function NewDataChip() {
  // The label wraps rather than being cut off in a narrow table column.
  return (
    <Chip
      size="small"
      variant="outlined"
      color="secondary"
      icon={<UpdateIcon />}
      label="New data since you decided"
      sx={{ color: "text.primary", maxWidth: "100%", height: "auto", minHeight: 24, "& .MuiChip-label": { whiteSpace: "normal", py: 0.25 } }}
    />
  );
}

export function RankBadge({ rank, cut }) {
  return (
    <Box
      aria-hidden={cut ? undefined : "true"}
      aria-label={cut ? "Cut" : undefined}
      role={cut ? "img" : undefined}
      sx={{ width: 36, height: 36, borderRadius: "50%", flexShrink: 0, display: "grid", placeItems: "center", bgcolor: "action.selected", fontWeight: 700, fontSize: "0.8125rem" }}
    >
      {cut ? <ContentCutIcon fontSize="small" /> : `#${rank}`}
    </Box>
  );
}

export function CutReasons({ item }) {
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      {item.cutReasons.map((r) => (
        <Typography key={`${r.traitId}-${r.rule}`} variant="body2" sx={{ display: "flex", gap: 0.75, alignItems: "flex-start" }}>
          <ContentCutIcon fontSize="small" aria-hidden="true" />
          {cutReasonText(r)}
        </Typography>
      ))}
    </Box>
  );
}

// "New data since you decided on 3 Dec 2026..." with the button that re-sends the same decision.
export function ReviewBlock({ item, busy, onReview }) {
  if (!item.decision?.rankingChanged) return null;
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography variant="body2">
        {`New data since you decided on ${decisionDate(item.decision.decidedAt)}. Look again, then keep the decision or change it.`}
      </Typography>
      <Button variant="outlined" disabled={busy} onClick={() => onReview(item)} sx={{ minHeight: 44, justifySelf: { xs: "stretch", sm: "start" } }}>
        Still right, mark as reviewed
      </Button>
    </Box>
  );
}

// Saving / Saved / error with Retry. A polite live line; the error is also an alert.
export function RowStatus({ state, onRetry, onDismiss, item }) {
  if (!state) return <Box aria-live="polite" />;
  if (state.status === "error" && state.kind === "note") return null; // shown in the note editor
  if (state.status === "error") {
    // Retry and Dismiss sit on their own row under the message, so it keeps the
    // full width of a phone card instead of wrapping beside the buttons.
    return (
      <Alert severity="error" role="alert" sx={{ "& .MuiAlert-message": { flex: 1, minWidth: 0 } }}>
        {state.message}
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.5, ml: -1 }}>
          <Button color="inherit" size="small" onClick={() => onRetry(item)} sx={{ minHeight: 44 }}>Retry</Button>
          <Button color="inherit" size="small" startIcon={<CloseIcon fontSize="small" />} onClick={() => onDismiss(item)} sx={{ minHeight: 44 }}>Dismiss</Button>
        </Box>
      </Alert>
    );
  }
  return (
    <Typography aria-live="polite" variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5, minHeight: 20 }}>
      {state.status === "saving" && "Saving…"}
      {state.status === "saved" && (
        <>
          <CheckIcon fontSize="small" aria-hidden="true" />
          Saved
        </>
      )}
    </Typography>
  );
}
