import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import AccessTimeIcon from "@mui/icons-material/AccessTime";
import UndoSnackbar from "../projects/UndoSnackbar.jsx";
import { formatLogDate } from "../../libs/season.js";

export const initials = (name = "") =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => Array.from(w)[0])
    .join("")
    .toUpperCase();

export const formatMoney = (n) => `$${Number(n || 0).toFixed(2)}`;

function LogRow({ log, showField, onDelete }) {
  const date = formatLogDate(log.workDate);
  return (
    <Box component="li" sx={{ display: "grid", gridTemplateColumns: "auto 1fr auto", gap: 1.25, alignItems: "center", py: 1, borderBottom: 1, borderColor: "divider" }}>
      <Box aria-hidden="true" sx={{ width: 30, height: 30, borderRadius: "50%", bgcolor: "action.selected", color: "primary.main", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12 }}>
        {initials(log.workerName)}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
          <Typography component="span" fontWeight={700} sx={{ wordBreak: "break-word" }}>
            {log.workerName}
          </Typography>
          <Typography component="span" color="text.secondary">
            · {date}
          </Typography>
          {showField && log.fieldName && <Chip size="small" label={log.fieldName} sx={{ maxWidth: 160 }} />}
        </Box>
        {log.note ? (
          <Typography sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{log.note}</Typography>
        ) : (
          <Typography color="text.secondary">No note</Typography>
        )}
        <Typography variant="caption" color="text.secondary">
          {log.hoursWorked}h × ${log.hourlyRateAtEntry}/h = {formatMoney(log.cost)}
        </Typography>
      </Box>
      <IconButton onClick={() => onDelete(log)} aria-label={`Delete entry by ${log.workerName}, ${date}`} sx={{ width: 44, height: 44 }}>
        <DeleteOutlineIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

// The journal feed with its states and the deferred delete with Undo.
// `journal` is the result of useFieldJournal.
export default function WorkLogFeed({ journal, showField = true, emptyHint = "Log hours to see the labour cost for this field." }) {
  const { status } = journal;
  let body;
  if (status === "loading") {
    body = (
      <Box role="status" aria-label="Loading journal" sx={{ display: "grid", gap: 1 }}>
        <Skeleton variant="rounded" height={56} />
        <Skeleton variant="rounded" height={56} />
      </Box>
    );
  } else if (status === "error") {
    body = (
      <Alert severity="error" action={<Button color="inherit" onClick={journal.retry} sx={{ minHeight: 44 }}>Retry</Button>}>
        Could not load the journal. Check your connection and try again.
      </Alert>
    );
  } else if (journal.items.length === 0 && !journal.hasMore) {
    body = (
      <Box sx={{ textAlign: "center", py: 3, border: "1px dashed", borderColor: "divider", borderRadius: 1 }}>
        <AccessTimeIcon color="primary" aria-hidden="true" />
        <Typography fontWeight={700}>No work logged yet</Typography>
        <Typography variant="body2" color="text.secondary">
          {emptyHint}
        </Typography>
      </Box>
    );
  } else {
    body = (
      <>
        <Box component="ul" aria-label="Work log entries" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {journal.items.map((log) => (
            <LogRow key={log.id} log={log} showField={showField} onDelete={journal.requestDelete} />
          ))}
        </Box>
        {journal.moreError && (
          <Alert severity="error" sx={{ mt: 1 }}>
            Could not load more entries.
          </Alert>
        )}
        {journal.hasMore && (
          <Button onClick={journal.loadMore} disabled={journal.loadingMore} sx={{ mt: 1, minHeight: 44 }}>
            Load more
          </Button>
        )}
        <Typography sx={{ pt: 1.5 }}>
          Total <strong>{Number(journal.totalHours.toFixed(2))}h</strong> · <strong>{formatMoney(journal.totalCost)}</strong>
        </Typography>
      </>
    );
  }
  return (
    <Box>
      {body}
      <UndoSnackbar
        undo={journal.undoLabel}
        notice={journal.notice}
        onUndo={journal.undoDelete}
        onDismissUndo={journal.confirmDelete}
        onDismissNotice={journal.clearNotice}
      />
    </Box>
  );
}
