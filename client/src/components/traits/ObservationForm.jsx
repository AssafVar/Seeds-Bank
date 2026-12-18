import React, { useEffect, useRef } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";
import FormHelperText from "@mui/material/FormHelperText";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import { NOTE_LIMIT, TEXT_VALUE_LIMIT, localToday, sortedOptions, valueHint } from "../../libs/observations";

// Pressed-state choice buttons: levels, options and yes/no. Not a radio group
// because "nothing picked yet" must be a valid state.
function Choices({ label, describedBy, invalid, scale, children }) {
  return (
    <Box
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      data-invalid={invalid || undefined}
      tabIndex={invalid ? -1 : undefined}
      // A scale is a row of equal levels (wrapping only when there are many); other choices size to their label.
      sx={scale ? { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(52px, 1fr))", gap: 1 } : { display: "flex", flexWrap: "wrap", gap: 1 }}
    >
      {children}
    </Box>
  );
}

const choiceSx = {
  minHeight: 44,
  minWidth: 44,
  px: 1.5,
  borderRadius: 2,
  textTransform: "none",
  color: "text.primary",
  borderColor: "divider",
  "&.Mui-selected, &.Mui-selected:hover": { bgcolor: "primary.main", color: "primary.contrastText", borderColor: "primary.main" },
  "&.Mui-selected .MuiTypography-root": { color: "primary.contrastText" },
};

function Choice({ selected, onPick, label, ariaLabel, compact, children }) {
  return (
    <ToggleButton value={label} selected={selected} onChange={() => onPick()} aria-label={ariaLabel} sx={{ ...choiceSx, ...(compact ? { px: 0.25, minWidth: 0 } : null), border: 1, flexDirection: "column", lineHeight: 1.2 }}>
      {children}
    </ToggleButton>
  );
}

// One observation entry: the value control for the trait's type, a date, an
// optional note and the buttons. Used for a new value and for an edit.
export default function ObservationForm({ trait, draft, nextLabel, onChange, onSave, onSaveAndNext, onCancel }) {
  const valueId = `obs-value-${trait.id}`;
  const errId = `${valueId}-error`;
  const rootRef = useRef(null);
  const { errors } = draft;
  const editing = draft.editId !== null;
  const hint = valueHint(trait);

  // Focus the first input when the form opens.
  useEffect(() => {
    const target = rootRef.current?.querySelector("input:not([type='date']), textarea, [aria-pressed]");
    target?.focus();
  }, []);

  const set = (changes) => onChange({ ...changes, touched: true });
  const pick = (v) => set({ value: String(v), errors: { ...errors, value: undefined } });

  let control;
  if (trait.type === "number") {
    control = (
      <TextField
        id={valueId}
        label="Value"
        value={draft.value}
        onChange={(e) => set({ value: e.target.value, errors: { ...errors, value: undefined } })}
        error={Boolean(errors.value)}
        helperText={errors.value || hint || undefined}
        placeholder="0"
        autoComplete="off"
        fullWidth
        inputProps={{ inputMode: "decimal", "aria-invalid": Boolean(errors.value) }}
        InputProps={{ endAdornment: trait.unit ? <InputAdornment position="end">{trait.unit}</InputAdornment> : undefined }}
        sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}
      />
    );
  } else if (trait.type === "text") {
    control = (
      <TextField
        id={valueId}
        label="Text"
        value={draft.value}
        onChange={(e) => set({ value: e.target.value, errors: { ...errors, value: undefined } })}
        error={Boolean(errors.value)}
        helperText={errors.value || `${draft.value.length} / ${TEXT_VALUE_LIMIT}`}
        multiline
        minRows={2}
        fullWidth
        inputProps={{ maxLength: TEXT_VALUE_LIMIT, "aria-invalid": Boolean(errors.value) }}
      />
    );
  } else {
    const options =
      trait.type === "boolean"
        ? [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }]
        : sortedOptions(trait);
    control = (
      <Box>
        <Typography component="div" variant="body2" sx={{ fontWeight: 600, mb: 0.5 }} id={`${valueId}-label`}>
          {trait.name}
        </Typography>
        <Choices label={trait.name} describedBy={errors.value ? errId : undefined} invalid={Boolean(errors.value)} scale={trait.type === "scale"}>
          {options.map((o, i) => (
            <Choice
              key={o.id}
              label={String(o.id)}
              selected={draft.value === String(o.id)}
              onPick={() => pick(o.id)}
              ariaLabel={trait.type === "scale" ? `${i + 1}, ${o.label}` : undefined}
              compact={trait.type === "scale"}
            >
              {trait.type === "scale" ? (
                <>
                  <span style={{ fontWeight: 700 }}>{i + 1}</span>
                  <span style={{ fontSize: "0.6875rem", overflowWrap: "break-word", maxWidth: "100%" }}>{o.label}</span>
                </>
              ) : (
                o.label
              )}
            </Choice>
          ))}
        </Choices>
        {errors.value && (
          <FormHelperText id={errId} error>
            {errors.value}
          </FormHelperText>
        )}
      </Box>
    );
  }

  return (
    <Box
      ref={rootRef}
      component="form"
      noValidate
      data-trait={trait.id}
      aria-label={editing ? `Edit ${trait.name} observation` : `New ${trait.name} observation`}
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
      sx={{ bgcolor: "action.hover", borderRadius: 2, p: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}
    >
      <Typography component="div" sx={{ fontWeight: 700 }}>
        {editing ? "Edit observation" : "New observation"}
      </Typography>
      {control}
      <TextField
        label="Date"
        type="date"
        value={draft.date}
        onChange={(e) => set({ date: e.target.value, errors: { ...errors, date: undefined } })}
        error={Boolean(errors.date)}
        helperText={errors.date || undefined}
        InputLabelProps={{ shrink: true }}
        inputProps={{ max: localToday(), "aria-invalid": Boolean(errors.date) }}
        sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}
      />
      {draft.showNote ? (
        <TextField
          label="Note (optional)"
          value={draft.note}
          onChange={(e) => set({ note: e.target.value, errors: { ...errors, note: undefined } })}
          error={Boolean(errors.note)}
          helperText={errors.note || undefined}
          placeholder="e.g. third fruit, lower truss"
          inputProps={{ maxLength: NOTE_LIMIT, "aria-invalid": Boolean(errors.note) }}
          sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}
        />
      ) : (
        <Box>
          <Button type="button" startIcon={<AddIcon />} onClick={() => onChange({ showNote: true })} sx={{ minHeight: 44 }}>
            Add a note
          </Button>
        </Box>
      )}
      {draft.general && (
        <Alert
          severity="error"
          role="alert"
          action={
            draft.retry ? (
              <Button color="inherit" size="small" onClick={onSave} disabled={draft.busy} sx={{ minHeight: 44, fontWeight: 700 }}>
                Retry
              </Button>
            ) : undefined
          }
        >
          {draft.general}
        </Alert>
      )}
      <Box sx={{ display: "flex", columnGap: 0.5, rowGap: 1, flexWrap: "wrap" }}>
        {/* A new value saves on the phone, so it works with no signal. Changing a value the server already has needs signal. */}
        {editing ? (
          <NeedsSignalButton type="submit" variant="contained" disabled={draft.busy} sx={{ minHeight: 44 }}>
            Save changes
          </NeedsSignalButton>
        ) : (
          <Button type="submit" variant="contained" disabled={draft.busy} sx={{ minHeight: 44 }}>
            Save
          </Button>
        )}
        {!editing && onSaveAndNext && (
          <Button type="button" variant="outlined" onClick={onSaveAndNext} disabled={draft.busy} sx={{ minHeight: 44 }}>
            {nextLabel}
          </Button>
        )}
        <Button type="button" onClick={onCancel} disabled={draft.busy} sx={{ minHeight: 44, px: 1.5, minWidth: 0 }}>
          Cancel
        </Button>
      </Box>
    </Box>
  );
}
