import React, { useRef } from "react";
import ButtonBase from "@mui/material/ButtonBase";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import CheckIcon from "@mui/icons-material/Check";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ContentCutIcon from "@mui/icons-material/ContentCut";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import NotesOutlinedIcon from "@mui/icons-material/NotesOutlined";
import RemoveCircleOutlineIcon from "@mui/icons-material/RemoveCircleOutline";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { WEIGHTS, scaleCutHelp, targetStatus } from "../../libs/targets";

const ICONS = {
  counts: CheckCircleOutlineIcon,
  cuts: ContentCutIcon,
  "needs-direction": WarningAmberIcon,
  "needs-wanted": WarningAmberIcon,
  unused: RemoveCircleOutlineIcon,
  notes: NotesOutlinedIcon,
};

// Status as icon plus text, never colour alone.
export function StatusChip({ trait }) {
  const status = targetStatus(trait);
  const Icon = ICONS[status.id];
  const sx =
    status.id === "counts"
      ? undefined
      : status.needsInput
        ? { bgcolor: (t) => alpha(t.palette.warning.main, 0.18), color: "text.primary", borderColor: "warning.main" }
        : { bgcolor: "background.paper", color: "text.secondary", borderColor: "divider" };
  return (
    <Chip
      size="small"
      icon={<Icon aria-hidden="true" />}
      label={status.label}
      color={status.id === "counts" ? "primary" : "default"}
      variant="outlined"
      sx={sx}
    />
  );
}

export function UnsavedChip() {
  return <Chip size="small" icon={<EditOutlinedIcon aria-hidden="true" />} label="Unsaved" color="primary" variant="outlined" />;
}

export function FieldLabel({ id, htmlFor, children }) {
  return (
    <Typography
      id={id}
      component={htmlFor ? "label" : "span"}
      htmlFor={htmlFor}
      sx={{ display: "block", fontSize: 12, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase", color: "text.secondary", mb: 0.5 }}
    >
      {children}
    </Typography>
  );
}

// A radio group drawn as joined buttons. Arrow keys move; Tab leaves the group.
export function Segmented({ options, value, onChange, disabled, labelledBy, ariaLabel, itemSx, fill = true }) {
  const refs = useRef([]);
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const move = (e, i) => {
    const key = e.key;
    const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + options.length) % options.length;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <Box role="radiogroup" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : ariaLabel} sx={{ display: "flex", gap: 0.5, flexWrap: fill ? "wrap" : "nowrap" }}>
      {options.map((o, i) => {
        const selected = o.value === value;
        return (
          <ButtonBase
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="radio"
            aria-checked={selected}
            tabIndex={i === index ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => move(e, i)}
            sx={{
              flex: fill ? 1 : "0 0 auto",
              minWidth: 44,
              minHeight: 44,
              px: 1,
              gap: 0.5,
              borderRadius: 2,
              border: 1,
              borderColor: selected ? "primary.main" : "divider",
              bgcolor: selected ? "primary.main" : "background.paper",
              color: selected ? "primary.contrastText" : "text.primary",
              fontWeight: selected ? 700 : 500,
              fontSize: 14,
              "&.Mui-disabled": { opacity: 0.5 },
              "&.Mui-focusVisible": { outline: 2, outlineStyle: "solid", outlineColor: "primary.main", outlineOffset: 2 },
              ...itemSx,
            }}
          >
            {selected && o.check !== false && <CheckIcon sx={{ fontSize: 16 }} aria-hidden="true" />}
            {o.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

export const weightOptions = WEIGHTS.map((w) => ({ value: w, label: String(w), check: false }));

export const directionOptions = (trait) =>
  trait.type === "boolean"
    ? [{ value: "higher", label: "Yes" }, { value: "lower", label: "No" }, { value: "none", label: "Not ranked" }]
    : [{ value: "higher", label: "Higher" }, { value: "lower", label: "Lower" }, { value: "none", label: "Not ranked" }];

const sorted = (trait) => [...(trait.options ?? [])].sort((a, b) => a.position - b.position);

// Native selects: reliable on phones and readable by every screen reader.
export function NativeSelect({ id, label, value, onChange, disabled, children, describedBy, sx }) {
  return (
    <TextField
      select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      SelectProps={{ native: true }}
      inputProps={{ "aria-label": label, "aria-describedby": describedBy }}
      fullWidth
      sx={{ "& .MuiInputBase-root": { minHeight: 44 }, ...sx }}
    >
      {children}
    </TextField>
  );
}

export function WantedSelect({ trait, draft, onChange, id, label, describedBy }) {
  return (
    <NativeSelect id={id} label={label} value={draft.desiredOptionId} onChange={(v) => onChange({ desiredOptionId: v })} describedBy={describedBy}>
      <option value="">Pick one</option>
      {sorted(trait).map((o) => (
        <option key={o.id} value={String(o.id)}>{o.label}</option>
      ))}
    </NativeSelect>
  );
}

// The cut limit controls for the trait's type. `compact` is the desktop grid.
export function CutFields({ trait, draft, onChange, onBlur, validation, row, compact, idPrefix, disabled }) {
  const wanted = sorted(trait).find((o) => String(o.id) === draft.desiredOptionId);
  const errorFor = (key) => row.fields[key] || (row.touched ? validation.errors[key] : "");
  const warnFor = (key) => (errorFor(key) ? "" : validation.warnings[key] || "");
  const name = trait.name;

  if (trait.type === "number") {
    const unit = trait.unit ? <InputAdornment position="end">{trait.unit}</InputAdornment> : null;
    const field = (key, text, short) => {
      const msg = errorFor(key) || warnFor(key);
      const id = `${idPrefix}-${key}`;
      return (
        <Box sx={{ flex: 1, minWidth: compact ? 100 : 130 }}>
          {!compact && <FieldLabel htmlFor={id}>{text}</FieldLabel>}
          <TextField
            id={id}
            value={draft[key]}
            onChange={(e) => onChange({ [key]: e.target.value })}
            onBlur={onBlur}
            disabled={disabled}
            placeholder="No limit"
            error={Boolean(errorFor(key))}
            InputProps={{ endAdornment: unit }}
            inputProps={{
              inputMode: "decimal",
              "aria-label": compact ? `${text}, ${name}` : undefined,
              "aria-invalid": Boolean(errorFor(key)),
              "aria-describedby": msg ? `${id}-msg` : undefined,
            }}
            fullWidth
            sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
          />
          {compact && <Typography variant="caption" color="text.secondary">{short}</Typography>}
          {msg && (
            <FormHelperText id={`${id}-msg`} error={Boolean(errorFor(key))} role={errorFor(key) ? "alert" : undefined} sx={{ mx: 0, display: "flex", gap: 0.5, alignItems: "flex-start" }}>
              {!errorFor(key) && <WarningAmberIcon sx={{ fontSize: 16, mt: "2px", color: "warning.main" }} aria-hidden="true" />}
              <span>{msg}</span>
            </FormHelperText>
          )}
        </Box>
      );
    };
    return (
      <Box sx={{ display: "flex", gap: 1, flexWrap: compact ? "nowrap" : "wrap" }}>
        {field("cutMin", "Cut if below", "Below")}
        {field("cutMax", "Cut if above", "Above")}
      </Box>
    );
  }

  if (trait.type === "scale") {
    const hasDirection = draft.direction === "higher" || draft.direction === "lower";
    const id = `${idPrefix}-cutOptionId`;
    const help = scaleCutHelp(trait, draft);
    const showHelp = Boolean(help) && (!compact || !hasDirection || Boolean(draft.cutOptionId));
    return (
      <Box>
        <NativeSelect
          id={id}
          label={compact ? `Cut plants, ${name}` : "Cut plants (optional)"}
          value={draft.cutOptionId}
          onChange={(v) => onChange({ cutOptionId: v })}
          disabled={disabled || !hasDirection}
          describedBy={showHelp ? `${id}-help` : undefined}
        >
          <option value="">No limit</option>
          {sorted(trait).map((o, i) => (
            <option key={o.id} value={String(o.id)}>{`Cut if worse than level ${i + 1} (${o.label})`}</option>
          ))}
        </NativeSelect>
        {showHelp && <FormHelperText id={`${id}-help`} sx={{ mx: 0 }}>{help}</FormHelperText>}
      </Box>
    );
  }

  if (trait.type === "boolean") {
    return (
      <NativeSelect
        id={`${idPrefix}-cutBool`}
        label={compact ? `Cut plants, ${name}` : "Cut plants (optional)"}
        value={draft.cutBool}
        onChange={(v) => onChange({ cutBool: v })}
        disabled={disabled}
      >
        <option value="">No limit</option>
        <option value="true">Must be Yes</option>
        <option value="false">Must be No</option>
      </NativeSelect>
    );
  }

  if (trait.type === "category") {
    const canCut = Boolean(wanted);
    return (
      <Box>
        <FormControlLabel
          sx={{ minHeight: 44, m: 0 }}
          disabled={disabled || !canCut}
          control={<Checkbox checked={Boolean(draft.cutNotWanted) && canCut} onChange={(e) => onChange({ cutNotWanted: e.target.checked })} sx={{ p: 1.25 }} inputProps={compact ? { "aria-label": `Not wanted, ${name}` } : undefined} />}
          label={compact ? "Not wanted" : `Cut plants that are not ${wanted?.label ?? "the wanted value"}`}
        />
        {!canCut && !compact && <FormHelperText sx={{ mx: 0 }}>Pick a wanted value first.</FormHelperText>}
      </Box>
    );
  }
  return null;
}
