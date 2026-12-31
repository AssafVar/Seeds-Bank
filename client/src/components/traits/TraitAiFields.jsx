import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormHelperText from "@mui/material/FormHelperText";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";

export const AI_TEXT_MAX = 300;
export const AI_TYPES = ["scale", "category", "boolean"];
export const AI_DISEASE_WARNING = "Photos cannot judge disease type. Use damage-level scales instead.";

// The "AI can suggest" part of the trait form. Shown only when the server has AI on. The tick is disabled
// for number and text traits (the server answers 400 ai_trait_type otherwise). Notes are plain text inputs
// capped at 300 characters; the AI treats them as hints, never as instructions.
//   options: the rows to describe, [{ key, label, note }] (scale levels or category options)
export default function TraitAiFields({ type, form, options, errors, onChange, onNote }) {
  const allowed = AI_TYPES.includes(type);
  const on = allowed && form.aiSuggest;
  const tooLong = (v) => v.length > AI_TEXT_MAX;
  return (
    <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, display: "grid", gap: 1.5, minWidth: 0 }}>
      <Typography component="legend" sx={{ fontWeight: 600, mb: 0.5 }}>AI help</Typography>
      <Box>
        <FormControlLabel
          control={
            <Checkbox
              checked={on}
              onChange={(e) => {
                if (allowed) onChange({ aiSuggest: e.target.checked });
              }}
              inputProps={{ "aria-describedby": "trait-ai-help", "aria-disabled": allowed ? undefined : "true" }}
              sx={allowed ? undefined : { opacity: 0.6, cursor: "default" }}
            />
          }
          label="AI can suggest this trait from photos"
          sx={{ minHeight: 44, mr: 0, ...(allowed ? {} : { color: "text.secondary", cursor: "default" }) }}
        />
        <FormHelperText id="trait-ai-help" sx={{ mt: 0, ml: 4 }}>
          {allowed
            ? "The AI only fills in this trait when you ask. Its answers stay “not confirmed” until you accept them."
            : "Only scale, category and yes/no traits can be suggested by the AI."}
        </FormHelperText>
      </Box>

      {on && (
        <>
          <TextField
            id="trait-ai-how"
            label="How to judge this from a photo (optional)"
            value={form.aiHowToJudge}
            onChange={(e) => onChange({ aiHowToJudge: e.target.value })}
            multiline
            minRows={2}
            error={tooLong(form.aiHowToJudge) || Boolean(errors.aiHowToJudge)}
            helperText={errors.aiHowToJudge || (tooLong(form.aiHowToJudge) ? `Use at most ${AI_TEXT_MAX} characters.` : `One or two sentences. Up to ${AI_TEXT_MAX} characters.`)}
            inputProps={{ "aria-invalid": tooLong(form.aiHowToJudge) || Boolean(errors.aiHowToJudge) }}
            fullWidth
          />

          {options.length > 0 && (
            <Box sx={{ display: "grid", gap: 1.5 }}>
              <Typography variant="body2" color="text.secondary">A short note per option helps the AI tell them apart (optional).</Typography>
              {options.map((o, i) => {
                const label = o.label.trim() || `option ${i + 1}`;
                const bad = tooLong(o.note);
                return (
                  <TextField
                    key={o.key}
                    label={`Note for ${label}`}
                    value={o.note}
                    onChange={(e) => onNote(o.key, e.target.value)}
                    multiline
                    minRows={1}
                    error={bad}
                    helperText={bad ? `Use at most ${AI_TEXT_MAX} characters.` : undefined}
                    inputProps={{ "aria-invalid": bad }}
                    placeholder="e.g. dusky red-brown, often green shoulders"
                    fullWidth
                  />
                );
              })}
            </Box>
          )}

          <Alert severity="warning" icon={<WarningAmberOutlinedIcon />} sx={{ alignItems: "center" }}>
            {AI_DISEASE_WARNING}
          </Alert>
          <Box>
            <FormControlLabel
              control={
                <Checkbox
                  checked={form.aiLessReliable}
                  onChange={(e) => onChange({ aiLessReliable: e.target.checked })}
                  inputProps={{ "aria-describedby": "trait-ai-less" }}
                />
              }
              label="The AI judges this less reliably"
              sx={{ minHeight: 44, mr: 0 }}
            />
            <FormHelperText id="trait-ai-less" sx={{ mt: 0, ml: 4 }}>
              Tick for leaf or whole-plant traits. The AI's values are marked “less reliable”.
            </FormHelperText>
          </Box>
        </>
      )}
    </Box>
  );
}
