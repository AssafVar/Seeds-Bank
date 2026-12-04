import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import { DECISIONS, decisionLabel } from "../../libs/selection";
import { DECISION_ICONS } from "./decisionMeta.jsx";

// Desktop only. Acts on the ticked rows of the current page by one bulk call.
export default function BulkBar({ count, hasFlagged, busy, error, onDecide, onReview, onClear, onRetry }) {
  return (
    <Paper
      role="region"
      aria-label="Bulk actions"
      variant="outlined"
      sx={{ position: "sticky", bottom: 8, zIndex: 4, mt: 1, p: 1, borderRadius: 3, display: "grid", gap: 1, bgcolor: "background.paper" }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography sx={{ fontWeight: 700, mr: 1 }}>{`${count} selected`}</Typography>
        {DECISIONS.map((d) => (
          <Button key={d} variant="outlined" disabled={busy} startIcon={DECISION_ICONS[d]} onClick={() => onDecide(d)} sx={{ minHeight: 44 }}>
            {decisionLabel(d)}
          </Button>
        ))}
        {hasFlagged && (
          <Button variant="outlined" disabled={busy} onClick={onReview} sx={{ minHeight: 44 }}>Mark as reviewed</Button>
        )}
        <Box sx={{ flex: 1 }} />
        {busy && (
          <Typography variant="body2" role="status" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <CircularProgress size={16} aria-hidden="true" />
            Saving…
          </Typography>
        )}
        <Button disabled={busy} onClick={onClear} sx={{ minHeight: 44 }}>Clear selection</Button>
      </Box>
      {error && (
        <Alert severity="error" role="alert" action={<Button color="inherit" size="small" onClick={onRetry} sx={{ minHeight: 44 }}>Try again</Button>}>
          {error}
        </Alert>
      )}
    </Paper>
  );
}
