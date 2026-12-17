import React, { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { NOTE_MAX, STORAGE_MAX, describeSeedError, lotsLabel, localToday, parentLabel, seedsLabel, shortDate, validateLotForm } from "../../libs/seeds";
import { addSeedLot, getSeedLot, getSeedLots, updateSeedLot } from "../../services/serverCalls";
import SeedSheet, { stackedAction } from "../seeds/SeedSheet.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const fromRow = (row, mode) =>
  mode === "edit"
    ? { count: row.seedCount === null || row.seedCount === undefined ? "" : String(row.seedCount), date: row.harvestedOn ?? "", storage: row.storage ?? "", note: row.note ?? "" }
    : { count: "", date: localToday(), storage: "", note: "" };

// Add a harvest to a pollination, add another one, or edit a lot: one form.
// mode: "add" | "another" | "edit". `row` is an Inventory row.
export default function LotSheet({ mode, row, userId, projectId, focusCount, onClose, onSaved, onGone }) {
  const editing = mode === "edit";
  const today = localToday();
  const [current, setCurrent] = useState(row);
  const [form, setForm] = useState(() => fromRow(row, mode));
  const [initial, setInitial] = useState(() => fromRow(row, mode));
  const [errors, setErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [lotCount, setLotCount] = useState(null);
  const busyRef = useRef(false);
  const sown = editing ? current.sownCount ?? 0 : 0;
  const tag = parentLabel(row);

  useEffect(() => {
    if (mode !== "another") return undefined;
    let live = true;
    getSeedLots(userId, projectId, { pollinationId: row.pollinationId, pageSize: 1 })
      .then((res) => live && setLotCount(res.totalCount ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [mode, userId, projectId, row.pollinationId]);

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((e) => {
      const next = { ...e };
      Object.keys(patch).forEach((k) => delete next[{ count: "seedCount", date: "harvestedOn", storage: "storage", note: "note" }[k]]);
      return next;
    });
  };
  const changed = form.count.trim() !== initial.count || form.date !== initial.date || form.storage.trim() !== initial.storage.trim() || form.note.trim() !== initial.note.trim();

  const submit = async () => {
    if (busyRef.current) return;
    const { errors: found, count } = validateLotForm({ count: form.count, date: form.date, sown, pollinatedOn: row.pollinatedOn, today });
    if (form.storage.trim().length > STORAGE_MAX) found.storage = "Storage is plain text of up to 100 characters.";
    if (form.note.trim().length > NOTE_MAX) found.note = "A note is plain text of up to 500 characters.";
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    const storage = form.storage.trim();
    const note = form.note.trim();
    busyRef.current = true;
    setBusy(true);
    try {
      if (editing) {
        await updateSeedLot(userId, projectId, current.lotId, { harvestedOn: form.date, seedCount: count, storage: storage || null, note: note || null, version: current.version });
        onSaved("Changes saved.");
      } else {
        await addSeedLot(userId, projectId, row.pollinationId, {
          harvestedOn: form.date,
          ...(count !== null && { seedCount: count }),
          ...(storage && { storage }),
          ...(note && { note }),
        });
        onSaved(count === null ? "Harvest saved. Add the seed count when you have it." : "Harvest saved.");
      }
    } catch (err) {
      busyRef.current = false;
      setBusy(false);
      const e = describeSeedError(err);
      if (e.code === "version_conflict") setProblem({ type: "conflict" });
      else if (e.kind === "not-found") setProblem({ type: "gone" });
      else if (e.field && ["seedCount", "harvestedOn", "storage", "note"].includes(e.field)) setErrors({ [e.field]: e.message });
      else if (e.kind === "rate") setProblem({ type: "retry", severity: "warning", message: e.message });
      else if (e.kind === "network") setProblem({ type: "retry", severity: "error", message: e.message });
      else setProblem({ type: "error", message: e.message });
      return;
    }
    busyRef.current = false;
  };

  const loadLatest = async () => {
    setBusy(true);
    try {
      const latest = await getSeedLot(userId, projectId, current.lotId);
      const values = fromRow(latest, "edit");
      setCurrent(latest);
      setForm(values);
      setInitial(values);
      setErrors({});
      setProblem(null);
    } catch (err) {
      const e = describeSeedError(err);
      setProblem(e.kind === "not-found" ? { type: "gone" } : { type: "error", message: e.message });
    }
    setBusy(false);
  };

  const title = editing ? "Edit harvest" : mode === "another" ? "Add another harvest" : "Add harvest";
  const subtitle = (
    <>
      {`${tag} · pollinated ${shortDate(row.pollinatedOn)}`}
      {mode === "another" && lotCount ? <Box component="span" sx={{ display: "block" }}>{`This plant already has ${lotsLabel(lotCount)}.`}</Box> : null}
    </>
  );
  const countHelper = errors.seedCount || (sown > 0 ? `${seedsLabel(sown)} ${sown === 1 ? "is" : "are"} already sown, so the count cannot be lower.` : "Leave empty if you have not counted yet. You can enter it later.");
  const counter = (text, from, max) => (text.length >= from ? `${text.length}/${max}` : "");

  return (
    <SeedSheet
      open
      titleId="lot-sheet-title"
      title={title}
      subtitle={subtitle}
      busy={busy}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      actions={
        <>
          <Button disabled={busy} onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
          <NeedsSignalButton type="submit" variant="contained" disabled={busy || (editing && !changed)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
            {busy ? "Saving…" : editing ? "Save changes" : "Save harvest"}
          </NeedsSignalButton>
        </>
      }
    >
      {editing && (
        <Typography variant="body2" color="text.secondary">
          {`Sown so far: ${seedsLabel(current.sownCount ?? 0)}${current.seedCount === null || current.seedCount === undefined ? "" : ` · Left: ${(current.remaining ?? 0).toLocaleString()}`}`}
        </Typography>
      )}
      {problem?.type === "conflict" && (
        <Alert severity="warning" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={loadLatest} sx={{ minHeight: 44 }}>Load the latest</Button>}>
          This lot was changed somewhere else. Your edits were not saved.
        </Alert>
      )}
      {problem?.type === "gone" && (
        <Alert severity="error" role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={onGone} sx={{ minHeight: 44 }}>Refresh the list</Button>}>
          {editing ? "This lot was removed elsewhere." : "This pollination was removed elsewhere."}
        </Alert>
      )}
      {problem?.type === "error" && <Alert severity="error" role="alert">{problem.message}</Alert>}
      {problem?.type === "retry" && (
        <Alert severity={problem.severity} role="alert" sx={stackedAction} action={<Button color="inherit" size="small" onClick={submit} sx={{ minHeight: 44 }}>Try again</Button>}>
          {problem.message}
        </Alert>
      )}
      <TextField
        id="lot-count"
        label="Seeds counted"
        value={form.count}
        onChange={(e) => set({ count: e.target.value })}
        autoFocus={focusCount || !editing}
        error={Boolean(errors.seedCount)}
        helperText={countHelper}
        FormHelperTextProps={{ role: errors.seedCount ? "alert" : undefined }}
        inputProps={{ inputMode: "numeric", "aria-invalid": Boolean(errors.seedCount), min: sown }}
        InputProps={{ sx: { fontSize: { xs: 24, sm: 16 }, minHeight: 44 } }}
        disabled={busy}
        fullWidth
      />
      <TextField
        id="lot-date"
        type="date"
        label="Harvest date"
        value={form.date}
        onChange={(e) => set({ date: e.target.value })}
        error={Boolean(errors.harvestedOn)}
        helperText={errors.harvestedOn || "The day the fruit was picked."}
        FormHelperTextProps={{ role: errors.harvestedOn ? "alert" : undefined }}
        InputLabelProps={{ shrink: true }}
        inputProps={{ min: row.pollinatedOn, max: today, "aria-invalid": Boolean(errors.harvestedOn) }}
        InputProps={{ sx: { minHeight: 44 } }}
        disabled={busy}
        fullWidth
      />
      <TextField
        id="lot-storage"
        label="Storage place (optional)"
        placeholder="e.g. Fridge 2, box B"
        value={form.storage}
        onChange={(e) => set({ storage: e.target.value })}
        error={Boolean(errors.storage)}
        helperText={errors.storage || [counter(form.storage, 80, STORAGE_MAX), "Storage is plain text of up to 100 characters."].filter(Boolean).join(" · ")}
        FormHelperTextProps={{ role: errors.storage ? "alert" : undefined }}
        inputProps={{ "aria-invalid": Boolean(errors.storage) }}
        InputProps={{ sx: { minHeight: 44 } }}
        disabled={busy}
        fullWidth
      />
      <TextField
        id="lot-note"
        label="Note (optional)"
        multiline
        minRows={2}
        value={form.note}
        onChange={(e) => set({ note: e.target.value })}
        error={Boolean(errors.note)}
        helperText={errors.note || [counter(form.note, 400, NOTE_MAX), "A note is plain text of up to 500 characters."].filter(Boolean).join(" · ")}
        FormHelperTextProps={{ role: errors.note ? "alert" : undefined }}
        inputProps={{ "aria-invalid": Boolean(errors.note) }}
        disabled={busy}
        fullWidth
      />
    </SeedSheet>
  );
}
