import React, { useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const observations = (n) => `${n} ${n === 1 ? "observation" : "observations"}`;

// Retire a trait. With no observations it is a plain delete. With observations
// the safe choice (archive) comes first; deleting them for good needs the
// trait name typed in. `onArchive()` and `onDelete(confirm)` are async and
// throw on failure; the message shows here.
export default function TraitRemoveDialog({ trait, onClose, onArchive, onDelete, errorMessage }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const n = trait.observationCount ?? 0;
  const canArchive = n > 0 && !trait.archived;
  const [mode, setMode] = useState(canArchive ? "archive" : "delete");
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const needsTyping = n > 0 && mode === "delete";
  const typedOk = typed.trim().toLowerCase() === trait.name.trim().toLowerCase();

  const go = async () => {
    setBusy(true);
    try {
      if (mode === "archive") await onArchive();
      else await onDelete(n > 0);
    } catch (e) {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      aria-labelledby="trait-remove-title"
      PaperProps={{ role: "alertdialog" }}
      fullWidth
      maxWidth="xs"
      sx={isPhone ? { "& .MuiDialog-container": { alignItems: "flex-end" }, "& .MuiDialog-paper": { m: 0, width: "100%", maxWidth: "100%", borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } } : undefined}
    >
      <DialogTitle id="trait-remove-title">{n > 0 ? `Remove “${trait.name}”?` : `Delete “${trait.name}”?`}</DialogTitle>
      <DialogContent sx={{ display: "grid", gap: 2 }}>
        {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
        {n === 0 ? (
          <Typography>“{trait.name}” has no observations, so nothing is lost.</Typography>
        ) : (
          <>
            <Typography>
              “{trait.name}” has <b>{observations(n)}</b>. What should happen to them?
            </Typography>
            <RadioGroup aria-label="What to do" value={mode} onChange={(e) => setMode(e.target.value)}>
              {canArchive && (
                <FormControlLabel
                  value="archive"
                  control={<Radio />}
                  sx={{ minHeight: 44, alignItems: "flex-start" }}
                  label={
                    <span>
                      <b>Archive (recommended)</b>
                      <Typography variant="body2" color="text.secondary">Hidden from entry and columns. History is kept and you can restore it.</Typography>
                    </span>
                  }
                />
              )}
              <FormControlLabel
                value="delete"
                control={<Radio />}
                sx={{ minHeight: 44, alignItems: "flex-start" }}
                label={
                  <span>
                    <b>Delete permanently</b>
                    <Typography variant="body2" color="text.secondary">Removes the trait and all {observations(n)}.</Typography>
                  </span>
                }
              />
            </RadioGroup>
          </>
        )}
        {needsTyping && (
          <>
            <Alert severity="error" icon={false}>
              <b>This cannot be undone.</b> All {observations(n)} of “{trait.name}” will be deleted for good.
            </Alert>
            <TextField
              label="Type the trait name to confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={trait.name}
              autoComplete="off"
              fullWidth
            />
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>Cancel</Button>
        {mode === "archive" ? (
          <NeedsSignalButton variant="contained" onClick={go} disabled={busy} sx={{ minHeight: 44 }}>Archive trait</NeedsSignalButton>
        ) : (
          <NeedsSignalButton variant="contained" color="error" onClick={go} disabled={busy || (needsTyping && !typedOk)} sx={{ minHeight: 44 }}>
            {n > 0 ? `Delete trait and ${observations(n)}` : "Delete trait"}
          </NeedsSignalButton>
        )}
      </DialogActions>
    </Dialog>
  );
}
