import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import Switch from "@mui/material/Switch";
import TextField from "@mui/material/TextField";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import LinkIcon from "@mui/icons-material/Link";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";
import { MAX_NAME, MAX_OPTIONS, MAX_TEXT, MIN_OPTIONS, kindLabel, typeLabel } from "../../libs/aiPopulation";
import { focusRing } from "../../styles/offlineStyle";
import ExamplePhotos from "./ExamplePhotos.jsx";

const fieldSx = { "& .MuiInputBase-root": { minHeight: 44 } };

// One draft trait: a header (name, chips, the switch to skip it) that opens into the editor. It edits local state
// only; `onChange(patch)` hands back the parts that changed.
export default function AiTraitCard({ trait, index, open, onToggleOpen, onChange, errors = {}, userId, projectId, covers, sampleSize }) {
  const id = `ai-trait-${index}`;
  // A category's options can be renamed, added and removed. A scale keeps its number of steps but its steps can be renamed.
  const canEditOptions = trait.type === "category" && !trait.reuse;
  const canRenameOptions = (trait.type === "category" || trait.type === "scale") && !trait.reuse;
  const locked = trait.reuse;
  const setOption = (j, patch) => onChange({ options: trait.options.map((o, k) => (k === j ? { ...o, ...patch } : o)) });
  const hasError = Object.keys(errors).length > 0;
  const name = trait.name.trim() || "Unnamed trait";

  return (
    <Box
      component="section"
      aria-labelledby={`${id}-title`}
      sx={{
        border: 1,
        borderColor: hasError ? "error.main" : "divider",
        borderRadius: 2,
        bgcolor: trait.on ? "background.paper" : "action.hover",
        overflow: "hidden",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, pr: 1 }}>
        <Box
          component="button"
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          onClick={onToggleOpen}
          sx={{ flex: 1, minWidth: 0, minHeight: 56, display: "flex", alignItems: "center", gap: 1, textAlign: "left", border: 0, bgcolor: "transparent", color: "text.primary", cursor: "pointer", p: 1.5, font: "inherit", ...focusRing }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography id={`${id}-title`} component="h3" sx={{ fontWeight: 700, fontSize: "1rem", overflowWrap: "anywhere" }}>
              {name}
            </Typography>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
              <Chip size="small" variant="outlined" label={typeLabel(trait.type)} />
              <Chip size="small" variant="outlined" label={kindLabel(trait.kind)} />
              {trait.lessReliable && <Chip size="small" color="warning" variant="outlined" icon={<WarningAmberOutlinedIcon />} label="Less reliable" />}
              {trait.existingTraitId !== null && trait.reuse && <Chip size="small" color="primary" variant="outlined" icon={<LinkIcon />} label="Uses your trait" />}
              {!trait.on && <Chip size="small" label="Skipped" />}
            </Box>
            {!open && (
              <Typography variant="body2" color="text.secondary" noWrap sx={{ mt: 0.5 }}>
                {trait.options.map((o) => o.label).join(", ")}
              </Typography>
            )}
            {!open && hasError && (
              <Typography variant="body2" color="error" sx={{ mt: 0.5 }}>
                Needs a fix
              </Typography>
            )}
          </Box>
          {open ? <ExpandLessIcon aria-hidden="true" /> : <ExpandMoreIcon aria-hidden="true" />}
        </Box>
        <Switch
          checked={trait.on}
          onChange={(e) => onChange({ on: e.target.checked })}
          inputProps={{ "aria-label": `Use ${name}` }}
          sx={{ width: 62, height: 44, p: 1.25, "& .MuiSwitch-switchBase": { p: 1.25 }, "& .MuiSwitch-input": { width: "100%", height: "100%", left: 0 }, ...focusRing }}
        />
      </Box>

      {open && (
        <Box id={`${id}-body`} sx={{ px: 1.5, pb: 2, display: "grid", gap: 2 }}>
          {!trait.on ? (
            <Typography color="text.secondary">Skipped. This trait will not be added and the AI will not score it.</Typography>
          ) : (
            <>
              {errors.general && <Alert severity="error" role="alert">{errors.general}</Alert>}
              {trait.existingTraitId !== null && (
                <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1.5, display: "grid", gap: 1 }}>
                  <Typography sx={{ fontWeight: 700 }}>You already have “{trait.name.trim() || "this trait"}”</Typography>
                  <Typography variant="body2" color="text.secondary">It has the same options. Using it keeps earlier generations comparable.</Typography>
                  <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={trait.reuse ? "use" : "new"}
                    aria-label="Use your trait or add a new one"
                    onChange={(e, v) => v && onChange({ reuse: v === "use" })}
                  >
                    <ToggleButton value="use" sx={{ minHeight: 44, textTransform: "none", ...focusRing }}>Use my trait</ToggleButton>
                    <ToggleButton value="new" sx={{ minHeight: 44, textTransform: "none", ...focusRing }}>Add as new trait</ToggleButton>
                  </ToggleButtonGroup>
                  {trait.reuse && (
                    <Typography variant="body2" color="text.secondary">Your trait is switched to “AI can suggest”. Its name and options stay as they are.</Typography>
                  )}
                </Box>
              )}
              {trait.lessReliable && (
                <Alert severity="warning" role="note" icon={<WarningAmberOutlinedIcon />}>
                  <b>Less reliable.</b> The AI is weaker at leaf and whole-plant traits than at fruit traits. Check its answers for this trait with extra care, or skip it with the switch.
                </Alert>
              )}
              <TextField
                label="Name"
                value={trait.name}
                onChange={(e) => onChange({ name: e.target.value })}
                disabled={locked}
                error={Boolean(errors.name)}
                helperText={errors.name}
                inputProps={{ maxLength: MAX_NAME + 20 }}
                sx={fieldSx}
                fullWidth
              />
              <TextField
                label="How to judge it (the AI reads this)"
                value={trait.howToJudge}
                onChange={(e) => onChange({ howToJudge: e.target.value })}
                disabled={locked}
                error={Boolean(errors.howToJudge)}
                helperText={errors.howToJudge}
                multiline
                minRows={2}
                inputProps={{ maxLength: MAX_TEXT + 50 }}
                fullWidth
              />
              <Typography component="h4" sx={{ fontWeight: 700 }}>Options</Typography>
              {errors.optionCount && <Typography color="error" variant="body2">{errors.optionCount}</Typography>}
              {trait.options.map((o, j) => (
                <Box key={j} sx={{ display: "grid", gap: 1, borderTop: j ? 1 : 0, borderColor: "divider", pt: j ? 1.5 : 0 }}>
                  <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
                    <TextField
                      label={`Option ${j + 1}`}
                      value={o.label}
                      onChange={(e) => setOption(j, { label: e.target.value })}
                      disabled={locked || !canRenameOptions}
                      error={Boolean(errors.options?.[j])}
                      helperText={errors.options?.[j]}
                      sx={{ ...fieldSx, flex: 1 }}
                    />
                    {canEditOptions && (
                      <IconButton
                        aria-label={`Remove option ${o.label || j + 1}`}
                        disabled={trait.options.length <= MIN_OPTIONS}
                        onClick={() => onChange({ options: trait.options.filter((_, k) => k !== j) })}
                        sx={{ width: 44, height: 44, mt: 0.5, ...focusRing }}
                      >
                        <DeleteOutlineIcon />
                      </IconButton>
                    )}
                  </Box>
                  <ExamplePhotos userId={userId} projectId={projectId} plantIds={o.examplePlantIds} covers={covers} label={`Example photos for ${o.label || `option ${j + 1}`}`} sampleSize={sampleSize} />
                  <TextField
                    label="Note for the AI (optional)"
                    value={o.note}
                    onChange={(e) => setOption(j, { note: e.target.value })}
                    disabled={locked}
                    error={Boolean(errors.notes?.[j])}
                    helperText={errors.notes?.[j]}
                    placeholder="e.g. how to tell it from the others"
                    sx={fieldSx}
                  />
                </Box>
              ))}
              {canEditOptions && (
                <Button
                  variant="outlined"
                  startIcon={<AddIcon />}
                  disabled={trait.options.length >= MAX_OPTIONS}
                  onClick={() => onChange({ options: [...trait.options, { label: "", note: "", examplePlantIds: [] }] })}
                  sx={{ minHeight: 44, justifySelf: "start", ...focusRing }}
                >
                  Add an option
                </Button>
              )}
            </>
          )}
        </Box>
      )}
    </Box>
  );
}
