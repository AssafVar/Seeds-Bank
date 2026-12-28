import React, { useEffect, useMemo, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { CROSS_REVERSE_MAX, addDays, crossesLabel, describeCrossError, groupBecomes, localToday, shortDate, tagList } from "../../libs/seeds";
import { crossBatch, crossPreview } from "../../services/serverCalls";
import SeedSheet, { stackedAction } from "../seeds/SeedSheet.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const MAX_CHIPS = 12;
const MAX_GROUPS = 8;
const MAX_PAIRS = 3;
const newId = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const timesText = (n) => (n === 1 ? "1 time" : `${n} times`);

// The "Becomes when sown" block: grouped placements from cross-preview. It is
// information only and never blocks recording.
function BecomesBlock({ preview, onRetry }) {
  let body;
  if (preview.status === "loading") {
    body = (
      <Box role="status" aria-label="Working out what these become" sx={{ display: "grid", gap: 0.5 }}>
        <Skeleton variant="text" width="70%" />
        <Skeleton variant="text" width="50%" />
      </Box>
    );
  } else if (preview.status === "error") {
    body = (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography variant="body2" color="text.secondary">Could not work out what these become. You can still record.</Typography>
        <Button size="small" onClick={onRetry} sx={{ minHeight: 44 }}>Try again</Button>
      </Box>
    );
  } else {
    const groups = groupBecomes(preview.items);
    const shown = groups.slice(0, MAX_GROUPS);
    body = (
      <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 0.5 }}>
        {shown.map((g) => (
          <Box component="li" key={g.key} sx={{ display: "flex", justifyContent: "space-between", gap: 1, fontSize: 14 }}>
            <span>{`${g.text}${g.direction === "reverse" ? " (reverse)" : ""}`}</span>
            <Box component="span" sx={{ flex: "none", color: "text.secondary" }}>{`· ${crossesLabel(g.count)}`}</Box>
          </Box>
        ))}
        {groups.length > MAX_GROUPS && <Box component="li" sx={{ fontSize: 14, color: "text.secondary" }}>{`+${groups.length - MAX_GROUPS} more`}</Box>}
      </Box>
    );
  }
  return (
    <Box sx={{ display: "grid", gap: 0.5 }}>
      <Typography variant="caption" color="text.secondary">Becomes when sown</Typography>
      {body}
      <Typography variant="caption" color="text.secondary">Final lines and generations are set when you sow.</Typography>
    </Box>
  );
}

// The confirm sheet of Mark crossed. `mothers`: [{ plantId, tag }] in tag order;
// `father`: { plantId, tag, populationName, ... }. One clientBatchId serves the
// same father, mothers, date and reverse switch, so a retry after a lost answer is
// a replay on the server, and "Record again" reuses it with allowRepeat.
export default function MarkCrossedSheet({ open, father, mothers, userId, projectId, populationId, onClose, onExited, onDone, onLeaveOut, onRefresh, onUntick, onFatherGone, onRepeat }) {
  const today = localToday();
  const [date, setDate] = useState(today);
  const [dateError, setDateError] = useState("");
  const [alsoReverse, setAlsoReverse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [note, setNote] = useState("");
  const [repeating, setRepeating] = useState(false);
  const [preview, setPreview] = useState({ status: "loading", items: [] });
  const [previewTick, setPreviewTick] = useState(0);
  const idRef = useRef({ key: "", id: "" });
  const busyRef = useRef(false);

  useEffect(() => {
    if (open) {
      setDate(localToday());
      setDateError("");
      setProblem(null);
      setNote("");
      setRepeating(false);
      setAlsoReverse(false);
    }
  }, [open]);

  const motherIds = useMemo(() => mothers.map((m) => m.plantId), [mothers]);
  const tagById = useMemo(() => ({ ...Object.fromEntries(mothers.map((m) => [m.plantId, m.tag])), [father?.plantId]: father?.tag }), [mothers, father]);
  const fatherId = father?.plantId;

  // The preview follows the pair and the switch; an older answer is dropped.
  useEffect(() => {
    if (!open || !fatherId || motherIds.length === 0) return undefined;
    let current = true;
    setPreview({ status: "loading", items: [] });
    crossPreview(userId, projectId, { fatherPlantId: fatherId, motherPlantIds: motherIds, alsoReverse })
      .then((res) => current && setPreview({ status: "ready", items: res?.items ?? [] }))
      .catch(() => current && setPreview({ status: "error", items: [] }));
    return () => {
      current = false;
    };
  }, [open, userId, projectId, fatherId, motherIds, alsoReverse, previewTick]);

  const batchId = () => {
    const key = `${fatherId}|${motherIds.join(",")}|${date}|${alsoReverse}`;
    if (idRef.current.key !== key || !idRef.current.id) idRef.current = { key, id: newId() };
    return idRef.current.id;
  };

  const rows = motherIds.length * (alsoReverse ? 2 : 1);
  const overReverse = alsoReverse && motherIds.length > CROSS_REVERSE_MAX;

  const submit = async (allowRepeat = false) => {
    if (busyRef.current || overReverse) return;
    if (!date || date > today) {
      setDateError("Pick a date that is not in the future.");
      return;
    }
    setDateError("");
    setProblem(null);
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await crossBatch(userId, projectId, {
        fatherPlantId: fatherId,
        motherPlantIds: motherIds,
        alsoReverse,
        pollinatedOn: date,
        clientBatchId: batchId(),
        allowRepeat: allowRepeat === true || repeating,
        expectKeepInPopulationId: populationId,
      });
      busyRef.current = false;
      setBusy(false);
      onDone({ result, date, mothers, father, count: result.pollinations?.length || rows });
    } catch (err) {
      busyRef.current = false;
      setBusy(false);
      const e = describeCrossError(err);
      const ids = e.plantIds.filter((id) => tagById[id]);
      const tags = ids.map((id) => tagById[id]);
      if (e.code === "already_crossed") setProblem({ type: "already", pairs: e.pairs, total: e.total || e.pairs.length });
      else if (e.code === "self_cross") setProblem({ type: "self", ids: ids.filter((id) => id !== fatherId) });
      else if (e.code === "parent_not_found") setProblem({ type: "missing" });
      else if (e.code === "not_kept" && e.field === "fatherPlantId") setProblem({ type: "fatherGone" });
      else if (e.code === "not_kept") setProblem({ type: "notKept", ids, tags, count: e.plantIds.length || ids.length });
      else if (e.code === "batch_mismatch") {
        idRef.current = { key: "", id: "" };
        setProblem({ type: "error", message: "This request was already used. Close this window and try again." });
      } else if (e.code === "quota_exceeded") setProblem({ type: "error", message: e.message });
      else if (e.field === "pollinatedOn") setDateError(e.message);
      else if (e.kind === "rate") setProblem({ type: "retry", severity: "warning", message: "Too many saves in a minute. Nothing was changed." });
      else if (e.kind === "forbidden" || e.kind === "validation" || e.kind === "conflict" || e.kind === "not-found") setProblem({ type: "error", message: e.message });
      else setProblem({ type: "retry", severity: "error", message: e.message });
    }
  };

  const recordAgain = (pairs) => {
    setRepeating(true);
    onRepeat?.(pairs.filter((p) => p.fatherPlantId === fatherId).map((p) => p.motherPlantId));
    submit(true);
  };

  const leaveOut = (pairs) => {
    const forward = pairs.filter((p) => p.fatherPlantId === fatherId).map((p) => p.motherPlantId);
    const reverseHit = pairs.some((p) => p.motherPlantId === fatherId);
    setProblem(null);
    if (reverseHit) {
      setAlsoReverse(false);
      setNote("Reverse crosses were left out.");
    }
    if (forward.length > 0) onLeaveOut(forward);
  };

  const shown = mothers.slice(0, MAX_CHIPS);
  const title = `Cross ${mothers.length === 1 ? "1 mother" : `${mothers.length} mothers`} with ${father?.tag ?? ""}`;
  const submitLabel = problem?.type === "already" ? `Record again (${rows})` : `Record ${crossesLabel(rows)}`;

  return (
    <SeedSheet
      open={open}
      titleId="mark-crossed-title"
      title={title}
      busy={busy}
      onClose={onClose}
      onExited={onExited}
      onSubmit={(e) => {
        e.preventDefault();
        if (problem?.type === "already") recordAgain(problem.pairs);
        else submit();
      }}
      actions={
        <>
          <Button disabled={busy} onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
          <NeedsSignalButton type="submit" variant="contained" disabled={busy || overReverse} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
            {busy ? "Saving…" : submitLabel}
          </NeedsSignalButton>
        </>
      }
    >
      <Typography>One pollination for each mother. No plants or seedlings are created now. You add the seed count after harvest.</Typography>
      <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, display: "grid", gap: 1 }}>
        <Box>
          <Typography variant="caption" color="text.secondary">Father</Typography>
          <Typography sx={{ fontWeight: 700, fontFamily: "monospace", overflowWrap: "anywhere" }}>{father?.tag}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{[father?.populationName, father?.lineName, father?.label].filter(Boolean).join(" · ")}</Typography>
        </Box>
        <Box>
          <Typography variant="caption" color="text.secondary">Mothers</Typography>
          <Box component="ul" aria-label="Mothers to cross" sx={{ listStyle: "none", m: 0, p: 0, display: "flex", flexWrap: "wrap", gap: 0.5, maxHeight: 96, overflowY: "auto" }}>
            {shown.map((p) => (
              <Box component="li" key={p.plantId}><Chip size="small" label={p.tag} sx={{ maxWidth: "100%" }} /></Box>
            ))}
            {mothers.length > MAX_CHIPS && <Box component="li"><Chip size="small" variant="outlined" label={`+${mothers.length - MAX_CHIPS} more`} /></Box>}
          </Box>
        </Box>
      </Paper>
      <BecomesBlock preview={preview} onRetry={() => setPreviewTick((n) => n + 1)} />
      <Box>
        <TextField
          id="crossed-date"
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
      <Box>
        <FormControlLabel
          control={<Switch checked={alsoReverse} disabled={busy} onChange={(e) => { setAlsoReverse(e.target.checked); setNote(""); setProblem(null); }} inputProps={{ "aria-describedby": "cross-reverse-help" }} />}
          label="Also record the reverse"
          sx={{ minHeight: 44, ml: 0 }}
        />
        <FormHelperText id="cross-reverse-help" sx={{ mx: 0 }}>
          {`Adds ${father?.tag} as the mother of each of the ${mothers.length}, as separate crosses.`}
        </FormHelperText>
        {overReverse && <Typography variant="body2" color="error" role="alert">With the reverse switch you can cross up to 500 mothers at a time.</Typography>}
      </Box>

      {note && <Alert severity="info">{note}</Alert>}
      {problem?.type === "already" && <RepeatAlert problem={problem} busy={busy} onAgain={() => recordAgain(problem.pairs)} onLeave={() => leaveOut(problem.pairs)} />}
      {problem?.type === "self" && (
        <Alert
          severity="error"
          role="alert"
          sx={stackedAction}
          action={problem.ids.length > 0 ? <Button color="inherit" size="small" onClick={() => { setProblem(null); onUntick(problem.ids); }} sx={{ minHeight: 44 }}>Untick it</Button> : null}
        >
          A plant cannot be crossed with itself. Use Mark selfed for that.
        </Alert>
      )}
      {problem?.type === "missing" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={() => { setProblem(null); onRefresh([]); }} sx={{ minHeight: 44 }}>Refresh the list</Button>}>
          A plant in this cross was not found. Refresh the list and try again.
        </Alert>
      )}
      {problem?.type === "fatherGone" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={() => { setProblem(null); onFatherGone(); }} sx={{ minHeight: 44 }}>Choose another father</Button>}>
          {`${father?.tag} is no longer kept, so it cannot be the father. Nothing was saved.`}
        </Alert>
      )}
      {problem?.type === "notKept" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={() => { setProblem(null); onRefresh(problem.ids); }} sx={{ minHeight: 44 }}>Refresh the list</Button>}>
          {`${problem.count === 1 ? "1 plant is" : `${problem.count} plants are`} no longer kept in this population: ${tagList(problem.tags)}. Nothing was saved.`}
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

// 409 already_crossed: nothing was saved. Record again or leave the pairs out.
function RepeatAlert({ problem, busy, onAgain, onLeave }) {
  const ref = useRef(null);
  // On a phone the alert can sit below the fold: bring it into view and focus it.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
    el.focus({ preventScroll: true });
  }, []);
  const { pairs, total } = problem;
  const one = total === 1 && pairs.length === 1;
  const line = (p) => `${p.motherTag} × ${p.fatherTag}`;
  return (
    <Alert
      ref={ref}
      tabIndex={-1}
      severity="warning"
      role="alert"
      sx={{ ...stackedAction, outline: "none" }}
      action={
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          <Button color="inherit" size="small" disabled={busy} onClick={onAgain} sx={{ minHeight: 44 }}>Record again</Button>
          <Button color="inherit" size="small" disabled={busy} onClick={onLeave} sx={{ minHeight: 44 }}>Leave them out</Button>
        </Box>
      }
    >
      {one ? `${line(pairs[0])} was already crossed${pairs[0].lastPollinatedOn ? ` on ${shortDate(pairs[0].lastPollinatedOn)}` : ""}.` : `${total} pairs were already crossed. Nothing was saved.`}
      {!one && (
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2 }}>
          {pairs.slice(0, MAX_PAIRS).map((p) => (
            <li key={`${p.motherPlantId}|${p.fatherPlantId}`}>{`${line(p)} · last ${shortDate(p.lastPollinatedOn)} · ${timesText(p.times)}`}</li>
          ))}
          {total > MAX_PAIRS && <li>{`and ${total - MAX_PAIRS} more`}</li>}
        </Box>
      )}
    </Alert>
  );
}
