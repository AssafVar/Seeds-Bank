import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { addDays, describeSeedError, localToday, plantsLabel, tagList } from "../../libs/seeds";
import { selfBatch } from "../../services/serverCalls";
import SeedSheet, { stackedAction } from "../seeds/SeedSheet.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const MAX_CHIPS = 12;
const newId = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

// The confirm sheet of Mark selfed. `plants`: [{ plantId, tag, selfedCount }] in
// tag order. The request keeps one clientBatchId for the same plants, date and
// repeat flag, so a retry after a lost answer is a replay on the server.
export default function MarkSelfedSheet({ open, plants, userId, projectId, populationId, onClose, onExited, onDone, onLeaveOut, onRefresh }) {
  const today = localToday();
  const [date, setDate] = useState(today);
  const [dateError, setDateError] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [forceRepeat, setForceRepeat] = useState(false);
  const idRef = useRef({ key: "", id: "" });
  const busyRef = useRef(false);

  useEffect(() => {
    if (open) {
      setDate(localToday());
      setDateError("");
      setProblem(null);
      setForceRepeat(false);
    }
  }, [open]);

  const repeatPlants = plants.filter((p) => p.selfedCount > 0);
  const repeatNeeded = repeatPlants.length > 0;
  const plantIds = useMemo(() => plants.map((p) => p.plantId), [plants]);
  const tagById = useMemo(() => Object.fromEntries(plants.map((p) => [p.plantId, p.tag])), [plants]);

  const batchId = (allowRepeat) => {
    const key = `${plantIds.join(",")}|${date}|${allowRepeat}`;
    if (idRef.current.key !== key || !idRef.current.id) idRef.current = { key, id: newId() };
    return idRef.current.id;
  };

  const submit = async (forceNow = false) => {
    if (busyRef.current) return;
    const allowRepeat = forceNow === true || forceRepeat || repeatNeeded;
    if (!date || date > today) {
      setDateError("Pick a date that is not in the future.");
      return;
    }
    setDateError("");
    setProblem(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await selfBatch(userId, projectId, {
        plantIds,
        pollinatedOn: date,
        clientBatchId: batchId(allowRepeat),
        allowRepeat,
        expectKeepInPopulationId: populationId,
      });
      busyRef.current = false;
      setBusy(false);
      onDone({ result, date, plants });
    } catch (err) {
      busyRef.current = false;
      setBusy(false);
      const e = describeSeedError(err);
      const ids = e.plantIds.filter((id) => tagById[id]);
      const tags = ids.map((id) => tagById[id]);
      if (e.code === "already_selfed") setProblem({ type: "already", ids, tags, count: e.plantIds.length || ids.length });
      else if (e.code === "not_kept") setProblem({ type: "notKept", ids, tags, count: e.plantIds.length || ids.length });
      else if (e.code === "batch_mismatch") {
        idRef.current = { key: "", id: "" };
        setProblem({ type: "error", message: "This request was already used. Close this window and try again." });
      } else if (e.field === "pollinatedOn") setDateError(e.message);
      else if (e.kind === "not-found") setProblem({ type: "gone" });
      else if (e.kind === "rate") setProblem({ type: "retry", severity: "warning", message: e.message });
      else if (e.kind === "forbidden") setProblem({ type: "error", message: e.message });
      else if (e.kind === "validation" || e.kind === "conflict") setProblem({ type: "error", message: e.message });
      else setProblem({ type: "retry", severity: "error", message: e.message });
    }
  };

  const countText = (n) => (n === 1 ? "1 plant was" : `${n} plants were`);
  const shown = plants.slice(0, MAX_CHIPS);
  const title = `Mark ${plantsLabel(plants.length)} selfed`;

  return (
    <SeedSheet
      open={open}
      titleId="mark-selfed-title"
      title={title}
      busy={busy}
      onClose={onClose}
      onExited={onExited}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      actions={
        <>
          <Button disabled={busy} onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
          <NeedsSignalButton type="submit" variant="contained" disabled={busy} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
            {busy ? "Saving…" : `Mark ${plants.length.toLocaleString()} selfed`}
          </NeedsSignalButton>
        </>
      }
    >
      <Typography>One pollination for each plant. No plants or seedlings are created now. You add the seed count after harvest.</Typography>
      <Box component="ul" aria-label="Plants to mark" sx={{ listStyle: "none", m: 0, p: 0, display: "flex", flexWrap: "wrap", gap: 0.5, maxHeight: 96, overflowY: "auto" }}>
        {shown.map((p) => (
          <Box component="li" key={p.plantId}><Chip size="small" label={p.tag} sx={{ maxWidth: "100%" }} /></Box>
        ))}
        {plants.length > MAX_CHIPS && <Box component="li"><Chip size="small" variant="outlined" label={`+${plants.length - MAX_CHIPS} more`} /></Box>}
      </Box>
      <Box>
        <TextField
          id="selfed-date"
          type="date"
          label="Pollination date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setDateError("");
          }}
          error={Boolean(dateError)}
          helperText={dateError || " "}
          FormHelperTextProps={{ role: dateError ? "alert" : undefined }}
          inputProps={{ max: today, "aria-invalid": Boolean(dateError) }}
          InputLabelProps={{ shrink: true }}
          disabled={busy}
          fullWidth
          sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
        />
        <Box sx={{ display: "flex", gap: 1, mt: 0.5 }}>
          {[["Today", today], ["Yesterday", addDays(today, -1)]].map(([label, value]) => (
            <Button key={label} size="small" variant={date === value ? "contained" : "outlined"} aria-pressed={date === value} disabled={busy} onClick={() => { setDate(value); setDateError(""); }} sx={{ minHeight: 44 }}>
              {label}
            </Button>
          ))}
        </Box>
      </Box>

      {repeatNeeded && (
        <Alert severity="warning">
          {`${tagList(repeatPlants.map((p) => p.tag))} ${repeatPlants.length === 1 ? "was" : "were"} already selfed. ${repeatPlants.length === 1 ? "It gets" : "They get"} another pollination.`}
        </Alert>
      )}

      {problem?.type === "already" && (
        <Alert
          severity="warning"
          role="alert"
          sx={stackedAction}
          action={
            <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
              <Button color="inherit" size="small" onClick={() => { setForceRepeat(true); submit(true); }} sx={{ minHeight: 44 }}>Record them again</Button>
              <Button color="inherit" size="small" onClick={() => { setProblem(null); onLeaveOut(problem.ids); }} sx={{ minHeight: 44 }}>Leave them out</Button>
            </Box>
          }
        >
          {`${countText(problem.count)} already selfed: ${tagList(problem.tags)}. Nothing was saved.`}
        </Alert>
      )}
      {problem?.type === "notKept" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={() => { setProblem(null); onRefresh(problem.ids); }} sx={{ minHeight: 44 }}>Refresh the list</Button>}>
          {`${problem.count === 1 ? "1 plant is" : `${problem.count} plants are`} no longer kept in this population: ${tagList(problem.tags)}. Nothing was saved.`}
        </Alert>
      )}
      {problem?.type === "gone" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" component={RouterLink} to={`/app/projects/${encodeURIComponent(projectId)}/lines`} sx={{ minHeight: 44 }}>Back to Lines</Button>}>
          This population was not found in this project. Go back to the project.
        </Alert>
      )}
      {problem?.type === "error" && <Alert severity="error" role="alert">{problem.message}</Alert>}
      {problem?.type === "retry" && (
        <Alert severity={problem.severity} role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={() => submit()} sx={{ minHeight: 44 }}>Try again</Button>}>
          {problem.message}
        </Alert>
      )}
    </SeedSheet>
  );
}
