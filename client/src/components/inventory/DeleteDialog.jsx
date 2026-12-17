import React, { useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import { describeSeedError, parentLabel, seedsLabel, shortDate } from "../../libs/seeds";
import { deletePollination, deleteSeedLot } from "../../services/serverCalls";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// Confirm, then delete a lot (row with a lot) or a pollination with no lot.
export default function DeleteDialog({ row, userId, projectId, onClose, onDeleted, onRefresh }) {
  const isLot = row.lotId !== null && row.lotId !== undefined;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const busyRef = useRef(false);
  const tag = parentLabel(row);
  const body = isLot
    ? `${tag} · harvested ${shortDate(row.harvestedOn) || "on an unknown day"} · ${row.seedCount === null || row.seedCount === undefined ? "seed not counted" : seedsLabel(row.seedCount)}. The record is removed. No plants are affected.`
    : `${tag} · pollinated ${shortDate(row.pollinatedOn)}. The record is removed. No plants are affected.`;

  const run = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      if (isLot) await deleteSeedLot(userId, projectId, row.lotId);
      else await deletePollination(userId, projectId, row.pollinationId);
      onDeleted(isLot ? "Lot deleted. The pollination is still in the list as Not harvested." : "Pollination deleted.");
    } catch (err) {
      const e = describeSeedError(err);
      if (e.status === 404) {
        onDeleted("It was already deleted.");
        return;
      }
      busyRef.current = false;
      setBusy(false);
      if (e.code === "has_sowings") setProblem({ type: "sown" });
      else if (e.code === "has_lots") setProblem({ type: "lots" });
      else if (e.kind === "rate") setProblem({ type: "error", severity: "warning", message: e.message.replace("saved", "deleted") });
      else if (e.kind === "forbidden") setProblem({ type: "error", severity: "error", message: e.message });
      else setProblem({ type: "error", severity: "error", message: "Could not delete. Check your connection and try again. Nothing was deleted." });
    }
  };

  const sown = problem?.type === "sown";
  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby="delete-title" aria-describedby="delete-text" fullWidth maxWidth="xs">
      <DialogTitle id="delete-title">{isLot ? "Delete this lot?" : "Delete this pollination?"}</DialogTitle>
      <DialogContent>
        <DialogContentText id="delete-text">{body}</DialogContentText>
        {sown && <Alert severity="info" role="alert" sx={{ mt: 1 }}>Seeds from this lot were sown, so it cannot be deleted.</Alert>}
        {problem?.type === "lots" && <Alert severity="warning" role="alert" sx={{ mt: 1 }}>This pollination now has seed lots. Refresh the list and delete the lot first.</Alert>}
        {problem?.type === "error" && <Alert severity={problem.severity} role="alert" sx={{ mt: 1 }}>{problem.message}</Alert>}
      </DialogContent>
      <DialogActions>
        {sown ? (
          <Button onClick={onClose} sx={{ minHeight: 44 }}>OK</Button>
        ) : problem?.type === "lots" ? (
          <Button onClick={onRefresh} sx={{ minHeight: 44 }}>Refresh the list</Button>
        ) : (
          <>
            <Button disabled={busy} onClick={onClose} sx={{ minHeight: 44 }}>Keep</Button>
            <NeedsSignalButton color="error" variant="contained" disabled={busy} onClick={run} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
              {busy ? "Deleting…" : isLot ? "Delete lot" : "Delete pollination"}
            </NeedsSignalButton>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
