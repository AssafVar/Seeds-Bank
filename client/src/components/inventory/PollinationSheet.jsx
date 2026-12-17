import React, { useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import { NOTE_MAX, describeSeedError, isIsoDate, localToday, parentLabel } from "../../libs/seeds";
import { updatePollination } from "../../services/serverCalls";
import SeedSheet, { stackedAction } from "../seeds/SeedSheet.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// Edit a pollination's date and note (from an Inventory row).
export default function PollinationSheet({ row, userId, projectId, onClose, onSaved, onGone }) {
  const today = localToday();
  const initial = { date: row.pollinatedOn, note: row.pollinationNote ?? "" };
  const [date, setDate] = useState(initial.date);
  const [note, setNote] = useState(initial.note);
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const changed = date !== initial.date || note.trim() !== initial.note.trim();

  const submit = async () => {
    if (busyRef.current) return;
    const found = {};
    if (!isIsoDate(date) || date > today) found.pollinatedOn = "Pick a date that is not in the future.";
    if (note.trim().length > NOTE_MAX) found.note = "A note is plain text of up to 500 characters.";
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await updatePollination(userId, projectId, row.pollinationId, { pollinatedOn: date, note: note.trim() || null, version: row.pollinationVersion });
      onSaved("Pollination saved.");
    } catch (err) {
      busyRef.current = false;
      setBusy(false);
      const e = describeSeedError(err);
      if (e.code === "version_conflict") setProblem({ type: "conflict" });
      else if (e.kind === "not-found") setProblem({ type: "gone" });
      else if (e.field === "pollinatedOn" || e.field === "note") setErrors({ [e.field]: e.message });
      else if (e.kind === "rate") setProblem({ type: "retry", severity: "warning", message: e.message });
      else if (e.kind === "network") setProblem({ type: "retry", severity: "error", message: e.message });
      else setProblem({ type: "error", message: e.message });
    }
  };

  return (
    <SeedSheet
      open
      titleId="pollination-sheet-title"
      title="Edit pollination"
      subtitle={parentLabel(row)}
      busy={busy}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      actions={
        <>
          <Button disabled={busy} onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
          <NeedsSignalButton type="submit" variant="contained" disabled={busy || !changed} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
            {busy ? "Saving…" : "Save"}
          </NeedsSignalButton>
        </>
      }
    >
      {problem?.type === "conflict" && (
        <Alert severity="warning" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={onGone} sx={{ minHeight: 44 }}>Refresh the list</Button>}>
          This pollination was changed somewhere else. Your edits were not saved.
        </Alert>
      )}
      {problem?.type === "gone" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={onGone} sx={{ minHeight: 44 }}>Refresh the list</Button>}>
          This pollination was removed elsewhere.
        </Alert>
      )}
      {problem?.type === "error" && <Alert severity="error" role="alert">{problem.message}</Alert>}
      {problem?.type === "retry" && (
        <Alert severity={problem.severity} role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={submit} sx={{ minHeight: 44 }}>Try again</Button>}>
          {problem.message}
        </Alert>
      )}
      <TextField
        id="pollination-date"
        type="date"
        label="Pollination date"
        value={date}
        onChange={(e) => {
          setDate(e.target.value);
          setErrors((x) => ({ ...x, pollinatedOn: undefined }));
        }}
        error={Boolean(errors.pollinatedOn)}
        helperText={errors.pollinatedOn || " "}
        FormHelperTextProps={{ role: errors.pollinatedOn ? "alert" : undefined }}
        InputLabelProps={{ shrink: true }}
        inputProps={{ max: today, "aria-invalid": Boolean(errors.pollinatedOn) }}
        InputProps={{ sx: { minHeight: 44 } }}
        disabled={busy}
        fullWidth
      />
      <TextField
        id="pollination-note"
        label="Note (optional)"
        multiline
        minRows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        error={Boolean(errors.note)}
        helperText={errors.note || `${note.length >= 400 ? `${note.length}/${NOTE_MAX} · ` : ""}A note is plain text of up to ${NOTE_MAX} characters.`}
        FormHelperTextProps={{ role: errors.note ? "alert" : undefined }}
        inputProps={{ "aria-invalid": Boolean(errors.note) }}
        disabled={busy}
        fullWidth
      />
    </SeedSheet>
  );
}
