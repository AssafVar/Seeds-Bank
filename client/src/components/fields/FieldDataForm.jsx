import React, { useEffect, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import FormControl from "@mui/material/FormControl";
import InputLabel from "@mui/material/InputLabel";
import MenuItem from "@mui/material/MenuItem";
import Select from "@mui/material/Select";
import TextField from "@mui/material/TextField";
import { updateFieldProperties } from "../../services/serverCalls";
import { STATUS_OPTIONS } from "../../libs/fieldStatus.js";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const dateValue = (v) => (typeof v === "string" ? v.slice(0, 10) : "");

// Status, variety, dates, yield and notes of one planted field, saved with an
// explicit Save. The spacing, name and sowing structure are sent back unchanged.
const initialValues = (field) => ({
    status: field.status || "planning",
    variety: field.variety || "Custom",
    sowingDate: dateValue(field.sowingDate),
    harvestDate: dateValue(field.harvestDate),
    yieldAmount: field.yieldAmount != null ? String(field.yieldAmount) : "",
    yieldUnit: field.yieldUnit || "",
    notes: field.notes || "",
});

export default function FieldDataForm({ userId, projectId, field, varieties, onSaved, onDirtyChange }) {
  const [values, setValues] = useState(() => initialValues(field));
  const [baseline, setBaseline] = useState(values);
  const dirty = JSON.stringify(values) !== JSON.stringify(baseline);
  useEffect(() => {
    if (onDirtyChange) onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange && onDirtyChange(false), [onDirtyChange]);
  const [errors, setErrors] = useState({});
  const [message, setMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (patch) => {
    setValues((prev) => ({ ...prev, ...patch }));
    setMessage(null);
  };

  const submit = async (e) => {
    e.preventDefault();
    const next = {};
    if (values.sowingDate && values.harvestDate && values.harvestDate < values.sowingDate) next.harvestDate = "Harvest cannot be before sowing.";
    if (values.yieldAmount !== "" && !(Number(values.yieldAmount) >= 0)) next.yieldAmount = "Enter zero or more.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setSaving(true);
    const updated = await updateFieldProperties(userId, projectId, field.id, {
      name: field.name,
      variety: values.variety === "Custom" ? null : values.variety,
      sowingStructure: field.sowingStructure,
      plantSpacing: field.plantSpacing,
      rowSpacing: field.rowSpacing,
      status: values.status,
      sowingDate: values.sowingDate || null,
      harvestDate: values.harvestDate || null,
      yieldAmount: values.yieldAmount !== "" ? Number(values.yieldAmount) : null,
      yieldUnit: values.yieldUnit.trim() || null,
      notes: values.notes.trim() || null,
    });
    setSaving(false);
    if (updated) {
      onSaved(updated);
      setBaseline(values);
      setMessage({ severity: "success", text: "Saved." });
    } else {
      setMessage({ severity: "error", text: "Could not save. Check the values and try again." });
    }
  };

  const varietyOptions = varieties.some((v) => v.name === values.variety) || values.variety === "Custom" ? varieties : [{ name: values.variety }, ...varieties];
  return (
    <Box component="form" onSubmit={submit} noValidate aria-label={`Season data for ${field.name}`} sx={{ display: "grid", gap: 1.5 }}>
      <FormControl fullWidth>
        <InputLabel id="data-status-label">Status</InputLabel>
        <Select labelId="data-status-label" label="Status" value={values.status} onChange={(e) => set({ status: e.target.value })}>
          {STATUS_OPTIONS.map((s) => (
            <MenuItem key={s.value} value={s.value}>
              {s.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      <FormControl fullWidth>
        <InputLabel id="data-variety-label">Variety</InputLabel>
        <Select labelId="data-variety-label" label="Variety" value={values.variety} onChange={(e) => set({ variety: e.target.value })}>
          <MenuItem value="Custom">Custom</MenuItem>
          {varietyOptions.map((v) => (
            <MenuItem key={v.name} value={v.name}>
              {v.name}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1.5 }}>
        <TextField label="Sowing date" type="date" InputLabelProps={{ shrink: true }} value={values.sowingDate} onChange={(e) => set({ sowingDate: e.target.value })} />
        <TextField
          label="Harvest date"
          type="date"
          InputLabelProps={{ shrink: true }}
          value={values.harvestDate}
          onChange={(e) => set({ harvestDate: e.target.value })}
          error={Boolean(errors.harvestDate)}
          helperText={errors.harvestDate}
        />
        <TextField
          label="Yield amount"
          type="number"
          value={values.yieldAmount}
          onChange={(e) => set({ yieldAmount: e.target.value })}
          inputProps={{ min: 0, step: "any" }}
          error={Boolean(errors.yieldAmount)}
          helperText={errors.yieldAmount}
        />
        <TextField label="Unit" placeholder="kg" value={values.yieldUnit} onChange={(e) => set({ yieldUnit: e.target.value })} inputProps={{ maxLength: 30 }} />
      </Box>
      <TextField
        label="Notes"
        multiline
        minRows={3}
        value={values.notes}
        onChange={(e) => set({ notes: e.target.value })}
        inputProps={{ maxLength: 2000 }}
        helperText={`${values.notes.length}/2000`}
      />
      {message && <Alert severity={message.severity}>{message.text}</Alert>}
      <NeedsSignalButton type="submit" variant="contained" disabled={saving} sx={{ minHeight: 44 }}>
        Save season data
      </NeedsSignalButton>
    </Box>
  );
}
