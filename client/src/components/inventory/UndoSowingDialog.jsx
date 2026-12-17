import React, { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import Typography from "@mui/material/Typography";
import { describeSeedError } from "../../libs/seeds";
import { lotsText, sowingTagsText } from "../../libs/sowing";
import { getSowing } from "../../services/serverCalls";
import { linesUrl, runUndo } from "./undoSowingFlow";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// Asks before undoing a sowing from a lot's history. It reads the sowing first, so the
// text uses the live counts and a blocked sowing says why.
export default function UndoSowingDialog({ userId, projectId, sowingId, onClose, onUndone }) {
  const [state, setState] = useState({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [tick, setTick] = useState(0);
  const busyRef = useRef(false);
  const keepRef = useRef(null);

  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    getSowing(userId, projectId, sowingId)
      .then((sowing) => live && setState({ status: "ready", sowing }))
      .catch((err) => {
        if (!live) return;
        const e = describeSeedError(err);
        setState({ status: e.kind === "not-found" ? "gone" : "error", message: e.kind === "forbidden" ? e.message : "Could not read this sowing. Check your connection and try again." });
      });
    return () => {
      live = false;
    };
  }, [userId, projectId, sowingId, tick]);

  useEffect(() => {
    if (state.status === "ready") keepRef.current?.focus();
  }, [state.status]);

  const close = () => {
    if (!busyRef.current) onClose();
  };
  const confirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setProblem("");
    const result = await runUndo(userId, projectId, sowingId);
    busyRef.current = false;
    setBusy(false);
    if (result.ok) onUndone(state.sowing, result);
    else setProblem(result.message);
  };

  const sowing = state.sowing;
  let title = "Undo this sowing?";
  let body = null;
  let actions = null;
  if (state.status === "loading") {
    title = "Undo this sowing?";
    body = <CircularProgress size={28} aria-label="Loading sowing" />;
    actions = <Button onClick={close} sx={{ minHeight: 44 }}>Keep sowing</Button>;
  } else if (state.status === "gone") {
    body = <Typography>Nothing to undo. It was already removed.</Typography>;
    actions = <Button onClick={() => onUndone(null, { ok: true, gone: true })} autoFocus sx={{ minHeight: 44 }}>Close</Button>;
  } else if (state.status === "error") {
    body = <Alert severity="error" role="alert">{state.message}</Alert>;
    actions = (
      <>
        <Button onClick={close} sx={{ minHeight: 44 }}>Close</Button>
        <Button variant="contained" onClick={() => setTick((n) => n + 1)} sx={{ minHeight: 44 }}>Try again</Button>
      </>
    );
  } else if (state.status === "ready" && !sowing.canUndo) {
    title = "This sowing cannot be undone";
    body = <Typography>{sowing.undoBlockedReason || "A seedling from this sowing already has data."}</Typography>;
    actions = (
      <>
        <Button component={RouterLink} to={linesUrl(projectId, sowing)} sx={{ minHeight: 44 }}>Open Lines</Button>
        <Button variant="contained" onClick={close} autoFocus sx={{ minHeight: 44 }}>Close</Button>
      </>
    );
  } else if (state.status === "ready") {
    const left = (sowing.populations ?? []).reduce((n, p) => n + (p.plantCount ?? 0), 0);
    const tags = sowingTagsText(sowing);
    const lotCount = (sowing.items ?? []).length;
    const removed = left < sowing.total ? `the ${left.toLocaleString()} seedlings that are left` : `${sowing.total.toLocaleString()} seedlings${tags ? ` (${tags})` : ""}`;
    body = (
      <>
        <Typography>
          {`This removes ${removed} and puts ${sowing.total.toLocaleString()} seeds back into ${lotCount > 1 ? `the ${lotsText(lotCount)} they came from` : "the lot"}. The tags are not reused. You can only undo while no seedling has data.`}
        </Typography>
        {lotCount > 1 && <Typography sx={{ mt: 1 }}>{`This undoes the whole sowing, from ${lotsText(lotCount)}.`}</Typography>}
        {problem && <Alert severity="error" role="alert" sx={{ mt: 2 }}>{problem}</Alert>}
      </>
    );
    actions = (
      <>
        <Button ref={keepRef} onClick={close} disabled={busy} sx={{ minHeight: 44 }}>Keep sowing</Button>
        <NeedsSignalButton variant="contained" color="error" onClick={confirm} disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
          {busy ? "Undoing…" : "Undo sowing"}
        </NeedsSignalButton>
      </>
    );
  }

  return (
    <Dialog open onClose={close} aria-labelledby="undo-sowing-title" fullWidth maxWidth="xs">
      <DialogTitle id="undo-sowing-title">{title}</DialogTitle>
      <DialogContent>{body}</DialogContent>
      <DialogActions sx={{ flexWrap: "wrap", gap: 1 }}>{actions}</DialogActions>
    </Dialog>
  );
}
