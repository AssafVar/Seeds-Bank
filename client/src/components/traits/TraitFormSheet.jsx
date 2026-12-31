import React, { useEffect, useMemo, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Drawer from "@mui/material/Drawer";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import FormLabel from "@mui/material/FormLabel";
import IconButton from "@mui/material/IconButton";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import { DIRECTIONS, TRAIT_TYPES, errorDetails, typeName } from "../../libs/traits";
import TraitPreview from "./TraitPreview.jsx";
import TraitAiFields, { AI_TEXT_MAX, AI_TYPES } from "./TraitAiFields.jsx";
import useAiStatus from "../../hooks/useAiStatus";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

export const NAME_MAX = 100;
export const UNIT_MAX = 20;
const LEVEL_MIN = 2;
const LEVEL_MAX = 9;
const DEFAULT_LEVELS = ["Weak", "Poor", "Average", "Good", "Very strong"];
const RANKED = ["number", "scale", "boolean"];

let rowKey = 0;
const row = (label = "", id = null, note = "") => ({ key: (rowKey += 1), id, label, note });

// Options a target or limit points at cannot be removed (the server answers 409
// option_in_use). Returns the message for the row, or "".
export function optionGuard(trait, option) {
  if (!trait || !option.id) return "";
  const target = trait.target ?? {};
  const name = option.label.trim() || "This option";
  if (target.desiredOptionId === option.id) return `“${name}” is the wanted value for this trait. Change the target before removing it.`;
  if (target.cutOptionId === option.id) return `“${name}” is used as a limit. Change the target before removing it.`;
  return "";
}

const sortedOptions = (t) => [...(t.options ?? [])].sort((a, b) => a.position - b.position);

// `source` is an existing trait (edit), a starter preset (new) or null.
export function initialForm(source, mode) {
  const s = source ?? {};
  const opts = sortedOptions(s).map((o) => row(o.label, o.id, o.aiNote ?? ""));
  const labelRows = (s.optionLabels ?? []).map((l) => row(l));
  const type = s.type ?? null;
  return {
    type,
    name: s.name ?? "",
    unit: s.unit ?? "",
    min: s.min === null || s.min === undefined ? "" : String(s.min),
    max: s.max === null || s.max === undefined ? "" : String(s.max),
    direction: s.direction ?? (mode === "new" && type !== "boolean" ? "higher" : "none"),
    levels: type === "scale" ? (opts.length ? opts : labelRows.length ? labelRows : DEFAULT_LEVELS.map((l) => row(l))) : [],
    options: type === "category" ? (opts.length ? opts : labelRows) : [],
    newOpt: "",
    aiSuggest: Boolean(s.aiSuggest) && AI_TYPES.includes(type),
    aiLessReliable: Boolean(s.aiLessReliable),
    aiHowToJudge: s.aiHowToJudge ?? "",
  };
}

const parseNumber = (text) => (text.trim() === "" ? null : Number(text));

// Returns { errors, body } — body only when there are no errors.
// `ai` is true when the AI part of the form is shown (the server has AI on); only then are AI fields sent.
export function validateForm(form, mode, trait, ai = false) {
  const errors = {};
  const name = form.name.trim();
  if (!name) errors.name = "Give the trait a name.";
  else if (name.length > NAME_MAX) errors.name = `Use at most ${NAME_MAX} characters.`;

  let min = null;
  let max = null;
  if (form.type === "number") {
    if (form.unit.trim().length > UNIT_MAX) errors.unit = `Use at most ${UNIT_MAX} characters.`;
    min = parseNumber(form.min);
    max = parseNumber(form.max);
    if (min !== null && !Number.isFinite(min)) errors.min = "Enter a number.";
    if (max !== null && !Number.isFinite(max)) errors.max = "Enter a number.";
    if (!errors.min && !errors.max && min !== null && max !== null && min > max) errors.max = "Maximum must be at least the minimum.";
  }

  let optionRows = [];
  if (form.type === "scale") {
    optionRows = form.levels.map((l) => ({ ...l, label: l.label.trim() }));
    if (optionRows.length < LEVEL_MIN) errors.options = "A scale needs at least 2 levels.";
    else if (optionRows.some((l) => !l.label)) errors.options = "Every level needs a label.";
  }
  if (form.type === "category") {
    optionRows = form.options.map((o) => ({ ...o, label: o.label.trim() }));
    if (form.newOpt.trim()) optionRows.push({ key: -1, id: null, label: form.newOpt.trim() });
    if (optionRows.length < 1) errors.options = "Add at least 1 option.";
  }
  const aiOn = ai && AI_TYPES.includes(form.type) && form.aiSuggest;
  if (aiOn) {
    if (form.aiHowToJudge.trim().length > AI_TEXT_MAX) errors.aiHowToJudge = `Use at most ${AI_TEXT_MAX} characters.`;
    if (optionRows.some((o) => (o.note ?? "").trim().length > AI_TEXT_MAX)) errors.form = `Each note can have up to ${AI_TEXT_MAX} characters.`;
  }
  if (Object.keys(errors).length) return { errors };

  const body = { name };
  if (mode === "new") body.type = form.type;
  if (form.type === "number") {
    body.unit = form.unit.trim() || null;
    body.min = min;
    body.max = max;
  }
  if (RANKED.includes(form.type)) body.direction = form.direction;
  if (form.type === "scale" || form.type === "category") {
    body.options = mode === "new" ? optionRows.map((o) => o.label) : optionRows.map((o) => (o.id ? { id: o.id, label: o.label } : { label: o.label }));
  }
  if (mode === "edit") body.displayOrder = trait.displayOrder;
  if (ai && AI_TYPES.includes(form.type)) {
    body.aiSuggest = form.aiSuggest;
    if (form.aiSuggest) {
      body.aiLessReliable = form.aiLessReliable;
      const how = form.aiHowToJudge.trim();
      // Create: no text is null. Update: an empty string clears the old text.
      body.aiHowToJudge = mode === "new" ? how || null : how;
      const note = (o) => (o.note ?? "").trim();
      if (mode === "new") {
        if (optionRows.length) body.aiOptionNotes = optionRows.map((o) => note(o) || null);
      } else if (optionRows.length) {
        body.options = optionRows.map((o) => (o.id ? { id: o.id, label: o.label, aiNote: note(o) } : { label: o.label, aiNote: note(o) }));
      }
    }
  }
  return { errors, body };
}

// Maps a failed save onto the form: a field message where the server names a
// field the form has, otherwise a message for the whole form.
export function serverErrors(err, form) {
  const info = errorDetails(err, "Could not save the trait. Nothing was changed.");
  const fieldMap = { name: "name", unit: "unit", min: "min", max: "max", options: "options", aiHowToJudge: "aiHowToJudge", direction: "form", type: "form" };
  const target = info.field ? fieldMap[info.field] : null;
  if (target && target !== "form") return { [target]: info.message };
  return { form: info.message };
}

function TypePicker({ onPick }) {
  return (
    <FormControl component="fieldset" sx={{ width: "100%" }}>
      <FormLabel component="legend" sx={{ mb: 1 }}>What kind of value do you record? You cannot change this later.</FormLabel>
      <Box role="radiogroup" aria-label="Trait type" sx={{ display: "grid", gap: 1 }}>
        {TRAIT_TYPES.map((t) => (
          <Button
            key={t.id}
            role="radio"
            aria-checked="false"
            variant="outlined"
            color="inherit"
            onClick={() => onPick(t.id)}
            sx={{ minHeight: 56, justifyContent: "flex-start", textAlign: "left", textTransform: "none", flexDirection: "column", alignItems: "flex-start" }}
          >
            <b>{t.name}</b>
            <Typography variant="caption" color="text.secondary">{t.desc}</Typography>
          </Button>
        ))}
      </Box>
    </FormControl>
  );
}

export default function TraitFormSheet({ mode, trait, preset, onClose, onSubmit }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [form, setForm] = useState(() => initialForm(mode === "edit" ? trait : preset, mode));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const ai = useAiStatus();
  const bodyRef = useRef(null);
  const editing = mode === "edit";
  const titleId = "trait-form-title";

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const pickType = (type) => setForm((f) => ({ ...initialForm({ type }, "new"), name: f.name }));

  // After a failed submit, put focus on the first field that has an error.
  useEffect(() => {
    if (!Object.keys(errors).length) return;
    const target = bodyRef.current?.querySelector('[aria-invalid="true"]') ?? bodyRef.current?.querySelector('[role="alert"]');
    if (target && typeof target.focus === "function") target.focus();
  }, [errors]);

  const submit = async (e) => {
    e.preventDefault();
    if (saving || !form.type) return;
    const result = validateForm(form, mode, trait, ai.enabled);
    setErrors(result.errors);
    if (!result.body) return;
    setSaving(true);
    try {
      await onSubmit(result.body);
    } catch (err) {
      setErrors(serverErrors(err, form));
      setSaving(false);
    }
  };

  const addOption = () => {
    const label = form.newOpt.trim();
    if (!label) return;
    set({ options: [...form.options, row(label)], newOpt: "" });
  };

  const setNote = (key, note) => {
    const apply = (list) => list.map((x) => (x.key === key ? { ...x, note } : x));
    set(form.type === "scale" ? { levels: apply(form.levels) } : { options: apply(form.options) });
  };
  const noteRows = form.type === "scale" ? form.levels : form.type === "category" ? form.options : [];

  const labelsOf = useMemo(() => (form.type === "scale" ? form.levels : form.options).map((o) => o.label), [form]);
  const err = (k) => Boolean(errors[k]);

  const paperSx = isPhone
    ? { height: "88%", borderTopLeftRadius: 16, borderTopRightRadius: 16 }
    : { width: 440, maxWidth: "100vw" };

  return (
    <Drawer
      open
      anchor={isPhone ? "bottom" : "right"}
      onClose={onClose}
      PaperProps={{ role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, sx: { display: "flex", flexDirection: "column", ...paperSx } }}
    >
      <Box component="form" onSubmit={submit} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0, flex: 1 }}>
        <Box sx={{ display: "flex", alignItems: "center", px: 2, py: 1, borderBottom: 1, borderColor: "divider" }}>
          <Typography id={titleId} variant="h6" component="h2" sx={{ flex: 1 }}>
            {editing ? "Edit trait" : "New trait"}
          </Typography>
          <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44 }}>
            <CloseIcon />
          </IconButton>
        </Box>

        <Box ref={bodyRef} sx={{ flex: 1, overflowY: "auto", p: 2, display: "grid", gap: 2, alignContent: "start" }}>
          {errors.form && <Alert severity="error" role="alert" tabIndex={-1}>{errors.form}</Alert>}

          {!form.type ? (
            <TypePicker onPick={pickType} />
          ) : (
            <>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <Typography variant="body2">
                  Type: <b>{typeName(form.type)}</b>
                </Typography>
                {editing ? (
                  <Typography variant="caption" color="text.secondary">The type cannot be changed.</Typography>
                ) : (
                  <Button size="small" onClick={() => set({ type: null })} sx={{ minHeight: 44 }}>Change type</Button>
                )}
              </Box>

              <TextField
                id="trait-name"
                label="Name"
                value={form.name}
                onChange={(e) => set({ name: e.target.value })}
                autoFocus={!editing}
                error={err("name")}
                helperText={errors.name || `Shown as the column title and when you record. Up to ${NAME_MAX} characters.`}
                inputProps={{ maxLength: NAME_MAX + 50, "aria-invalid": err("name") }}
                placeholder="e.g. Fruit weight"
                fullWidth
              />

              {form.type === "number" && (
                <>
                  <TextField
                    id="trait-unit"
                    label="Unit (optional)"
                    value={form.unit}
                    onChange={(e) => set({ unit: e.target.value })}
                    error={err("unit")}
                    helperText={errors.unit}
                    inputProps={{ "aria-invalid": err("unit") }}
                    placeholder="g, mm, days"
                    sx={{ maxWidth: 200 }}
                  />
                  <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1.5 }}>
                    <TextField id="trait-min" label="Minimum (optional)" value={form.min} onChange={(e) => set({ min: e.target.value })} error={err("min")} helperText={errors.min} inputProps={{ inputMode: "decimal", "aria-invalid": err("min") }} />
                    <TextField id="trait-max" label="Maximum (optional)" value={form.max} onChange={(e) => set({ max: e.target.value })} error={err("max")} helperText={errors.max} inputProps={{ inputMode: "decimal", "aria-invalid": err("max") }} />
                  </Box>
                </>
              )}

              {form.type === "scale" && (
                <FormControl component="fieldset" error={err("options")}>
                  <FormLabel component="legend">Levels, lowest first</FormLabel>
                  {form.levels.map((l, i) => {
                    const guard = editing ? optionGuard(trait, l) : "";
                    return (
                    <Box key={l.key} sx={{ mt: 1 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                      <Typography sx={{ width: 20, textAlign: "right" }} color="text.secondary">{i + 1}</Typography>
                      <TextField
                        size="small"
                        value={l.label}
                        onChange={(e) => set({ levels: form.levels.map((x) => (x.key === l.key ? { ...x, label: e.target.value } : x)) })}
                        inputProps={{ "aria-label": `Label for level ${i + 1}`, maxLength: 24, "aria-invalid": err("options") && !l.label.trim() }}
                        error={err("options") && !l.label.trim()}
                        fullWidth
                        sx={{ "& .MuiInputBase-root": { minHeight: 44 } }}
                      />
                      <IconButton
                        aria-label={`Remove level ${i + 1}`}
                        disabled={form.levels.length <= LEVEL_MIN}
                        aria-disabled={Boolean(guard) || form.levels.length <= LEVEL_MIN}
                        aria-describedby={guard ? `guard-${l.key}` : undefined}
                        onClick={() => {
                          if (!guard) set({ levels: form.levels.filter((x) => x.key !== l.key) });
                        }}
                        sx={{ width: 44, height: 44, opacity: guard ? 0.4 : undefined }}
                      >
                        <CloseIcon fontSize="small" />
                      </IconButton>
                    </Box>
                    {guard && <FormHelperText id={`guard-${l.key}`} sx={{ ml: 3.5 }}>{guard}</FormHelperText>}
                    </Box>
                    );
                  })}
                  {errors.options && <FormHelperText role="alert">{errors.options}</FormHelperText>}
                  <Button
                    startIcon={<AddIcon />}
                    disabled={form.levels.length >= LEVEL_MAX}
                    onClick={() => set({ levels: [...form.levels, row("")] })}
                    sx={{ alignSelf: "flex-start", minHeight: 44, mt: 0.5 }}
                  >
                    Add level
                  </Button>
                  <FormHelperText>2 to {LEVEL_MAX} levels.{mode === "edit" ? " A level that has observations cannot be removed." : ""}</FormHelperText>
                </FormControl>
              )}

              {form.type === "category" && (
                <FormControl component="fieldset" error={err("options")}>
                  <FormLabel component="legend">Options</FormLabel>
                  <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, my: 1 }}>
                    {form.options.map((o) => (
                      <Box key={o.key} sx={{ display: "inline-flex", alignItems: "center", border: 1, borderColor: "divider", borderRadius: 4, pl: 1.5 }}>
                        <span>{o.label}</span>
                        <IconButton
                          aria-label={`Remove ${o.label}`}
                          size="small"
                          aria-disabled={Boolean(editing && optionGuard(trait, o))}
                          aria-describedby={editing && optionGuard(trait, o) ? `guard-${o.key}` : undefined}
                          onClick={() => {
                            if (!(editing && optionGuard(trait, o))) set({ options: form.options.filter((x) => x.key !== o.key) });
                          }}
                          sx={{ width: 44, height: 44, opacity: editing && optionGuard(trait, o) ? 0.4 : undefined }}
                        >
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    ))}
                  </Box>
                  {editing &&
                    form.options.map((o) => {
                      const guard = optionGuard(trait, o);
                      return guard ? <FormHelperText key={o.key} id={`guard-${o.key}`}>{guard}</FormHelperText> : null;
                    })}
                  <Box sx={{ display: "flex", gap: 1 }}>
                    <TextField
                      size="small"
                      value={form.newOpt}
                      onChange={(e) => set({ newOpt: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addOption();
                        }
                      }}
                      placeholder="Add an option, then Enter"
                      inputProps={{ "aria-label": "New option", maxLength: 30, "aria-invalid": err("options") }}
                      error={err("options")}
                      fullWidth
                      sx={{ "& .MuiInputBase-root": { minHeight: 44 }, "& .MuiInputBase-input": { boxSizing: "border-box", height: 44 } }}
                    />
                    <Button variant="outlined" onClick={addOption} sx={{ minHeight: 44 }}>Add</Button>
                  </Box>
                  {errors.options && <FormHelperText role="alert">{errors.options}</FormHelperText>}
                  <FormHelperText>At least 1 option. Options are not ranked.</FormHelperText>
                </FormControl>
              )}

              {form.type === "boolean" && <Typography variant="body2" color="text.secondary">Records Yes or No.</Typography>}
              {form.type === "text" && <Typography variant="body2" color="text.secondary">Short text up to 500 characters. Nothing else to set.</Typography>}

              {RANKED.includes(form.type) && (
                <FormControl component="fieldset">
                  <FormLabel component="legend">Which way is better? (optional)</FormLabel>
                  <RadioGroup row value={form.direction} onChange={(e) => set({ direction: e.target.value })} aria-label="Direction">
                    {DIRECTIONS.map((d) => (
                      <FormControlLabel key={d.id} value={d.id} control={<Radio />} label={d.label} sx={{ minHeight: 44, mr: 2 }} />
                    ))}
                  </RadioGroup>
                  <FormHelperText>Used later when you rank and select.</FormHelperText>
                </FormControl>
              )}

              {ai.enabled && <TraitAiFields type={form.type} form={form} options={noteRows} errors={errors} onChange={set} onNote={setNote} />}

              <TraitPreview type={form.type} name={form.name} unit={form.unit} levels={form.type === "scale" ? labelsOf : []} options={form.type === "category" ? labelsOf : []} />
            </>
          )}
        </Box>

        <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, p: 2, borderTop: 1, borderColor: "divider" }}>
          <Button onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
          {form.type && (
            <NeedsSignalButton type="submit" variant="contained" disabled={saving} sx={{ minHeight: 44 }}>
              {saving ? "Saving…" : editing ? "Save changes" : "Add trait"}
            </NeedsSignalButton>
          )}
        </Box>
      </Box>
    </Drawer>
  );
}
