import React, { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import { NOTE_MAX } from "../../libs/selection";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// Opens inline (never a sheet, so the keyboard cannot hide it). A longer paste
// shows an error instead of being cut. An unsaved note warns before the tab closes.
export default function NoteEditor({ initial = "", busy = false, error = "", onSave, onCancel }) {
  const [text, setText] = useState(initial);
  const tooLong = text.length > NOTE_MAX;
  const dirty = text !== initial;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <TextField
        label="Note"
        multiline
        minRows={3}
        value={text}
        autoFocus
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        error={tooLong || Boolean(error)}
        helperText={tooLong ? "Notes can be up to 500 characters." : error || `${text.length} / ${NOTE_MAX}`}
        onKeyDown={(e) => e.stopPropagation()}
        size="small"
      />
      <Box sx={{ display: "flex", gap: 1 }}>
        <NeedsSignalButton
          variant="contained"
          disabled={tooLong || busy}
          onClick={() => onSave(text.trim())}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
          sx={{ minHeight: 44 }}
        >
          Save note
        </NeedsSignalButton>
        <Button onClick={onCancel} disabled={busy} sx={{ minHeight: 44 }}>Cancel</Button>
      </Box>
    </Box>
  );
}
