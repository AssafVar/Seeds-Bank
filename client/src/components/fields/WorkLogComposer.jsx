import React, { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import FormControl from "@mui/material/FormControl";
import FormHelperText from "@mui/material/FormHelperText";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import { createFieldWorkLog, extractErrorMessage, getWorkers } from "../../services/serverCalls";
import { todayInputValue } from "../../libs/season.js";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

export const NOTE_MAX = 500;
export const HOURS_MAX = 24;
const MIN_DATE = "2000-01-01";

const addYear = () => {
  const d = new Date();
  return todayInputValue(new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()));
};

// "New entry" form of the journal. With sub-fields, chips choose which one the
// entry is for; otherwise it is logged on `fieldId`. Workers show by name only.
export default function WorkLogComposer({ userId, projectId, fieldId, subFields = [], selectedSubId = null, onSelectSub, onCreated, title = "New entry", hideTitle = false }) {
  const [workers, setWorkers] = useState(null);
  const [workerId, setWorkerId] = useState("");
  const [workDate, setWorkDate] = useState(() => todayInputValue());
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.resolve(getWorkers()).then((data) => live && setWorkers(Array.isArray(data) ? data : []));
    return () => {
      live = false;
    };
  }, []);

  const hasSubs = subFields.length > 0;
  const targetId = hasSubs ? selectedSubId ?? subFields[0].id : fieldId;

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    const h = Number(hours);
    if (!workerId) next.worker = "Pick a worker.";
    if (!workDate) next.date = "Pick a date.";
    if (hours === "" || !Number.isFinite(h) || h <= 0 || h > HOURS_MAX) next.hours = `Enter hours above 0 and up to ${HOURS_MAX}.`;
    setErrors(next);
    setFormError("");
    if (Object.keys(next).length) return;
    setSaving(true);
    try {
      const created = await createFieldWorkLog(userId, projectId, targetId, {
        workerId: Number(workerId),
        workDate,
        hoursWorked: h,
        note: note.trim() || null,
      });
      onCreated(created);
      setHours("");
      setNote("");
    } catch (err) {
      setFormError(extractErrorMessage(err, "Could not add the entry. Try again."));
    } finally {
      setSaving(false);
    }
  };

  const noWorkers = workers !== null && workers.length === 0;
  return (
    <Box component="form" onSubmit={submit} noValidate aria-label={title} sx={{ display: "grid", gap: 1.5 }}>
      {!hideTitle && (
        <Typography variant="h2" component="h2">
          {title}
        </Typography>
      )}
      {hasSubs && (
        <Box>
          <Typography variant="caption" color="text.secondary" id="log-for-label">
            For
          </Typography>
          <Box role="group" aria-labelledby="log-for-label" sx={{ display: "flex", gap: 0.75, overflowX: "auto", py: 0.5 }}>
            {subFields.map((f) => (
              <Chip
                key={f.id}
                label={f.name}
                clickable
                aria-pressed={f.id === targetId}
                color={f.id === targetId ? "primary" : "default"}
                variant={f.id === targetId ? "filled" : "outlined"}
                onClick={() => onSelectSub && onSelectSub(f.id)}
                sx={{ minHeight: 44, maxWidth: 200 }}
              />
            ))}
          </Box>
        </Box>
      )}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1.5 }}>
        <FormControl fullWidth error={Boolean(errors.worker)}>
          <InputLabel id="log-worker-label">Worker</InputLabel>
          <Select
            labelId="log-worker-label"
            label="Worker"
            value={workerId}
            onChange={(e) => setWorkerId(e.target.value)}
            disabled={workers === null || noWorkers}
            inputProps={{ "aria-describedby": errors.worker ? "log-worker-error" : undefined }}
          >
            {(workers || []).map((w) => (
              <MenuItem key={w.id} value={w.id}>
                {w.name}
              </MenuItem>
            ))}
          </Select>
          {(errors.worker || noWorkers || workers === null) && (
            <FormHelperText id="log-worker-error">{workers === null ? "Loading workers..." : noWorkers ? "No workers have been added yet." : errors.worker}</FormHelperText>
          )}
        </FormControl>
        <TextField
          label="Date"
          type="date"
          value={workDate}
          onChange={(e) => setWorkDate(e.target.value)}
          InputLabelProps={{ shrink: true }}
          inputProps={{ min: MIN_DATE, max: addYear() }}
          error={Boolean(errors.date)}
          helperText={errors.date}
        />
      </Box>
      <TextField
        label="Hours"
        type="number"
        value={hours}
        onChange={(e) => setHours(e.target.value)}
        inputProps={{ min: 0.01, max: HOURS_MAX, step: 0.5, inputMode: "decimal" }}
        placeholder="3.5"
        error={Boolean(errors.hours)}
        helperText={errors.hours}
        FormHelperTextProps={errors.hours ? { role: "alert" } : undefined}
      />
      <TextField
        label="What was done"
        multiline
        minRows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        inputProps={{ maxLength: NOTE_MAX }}
        placeholder="Tied second row, removed suckers"
        helperText={`${note.length}/${NOTE_MAX}`}
      />
      {formError && <Alert severity="error">{formError}</Alert>}
      <NeedsSignalButton type="submit" variant="contained" startIcon={<AddIcon />} disabled={saving || noWorkers} sx={{ minHeight: 44 }}>
        Add to journal
      </NeedsSignalButton>
    </Box>
  );
}
