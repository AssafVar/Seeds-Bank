import React, { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Collapse from "@mui/material/Collapse";
import Divider from "@mui/material/Divider";
import FormHelperText from "@mui/material/FormHelperText";
import Typography from "@mui/material/Typography";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { isDirty, isRankedType, targetLine, validateDraft } from "../../libs/targets";
import { CutFields, FieldLabel, Segmented, StatusChip, UnsavedChip, WantedSelect, directionOptions, weightOptions } from "./TargetFields.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const TEXT_INFO = "Text is for notes only. It never ranks or cuts plants, so there is nothing to set.";

// The phone card's target row and inline panel. Drafts live in the shared
// editing hook, so the panel can collapse without losing them.
export default function TargetEditor({ trait, editing, open, onToggle, toggleRef }) {
  const [infoOpen, setInfoOpen] = useState(false);
  const panelRef = useRef(null);
  const draft = editing.draftFor(trait);
  const row = editing.rowOf(trait.id);
  const validation = validateDraft(trait, draft);
  const dirty = isDirty(trait, draft);
  const panelId = `target-panel-${trait.id}`;
  const idPrefix = `target-${trait.id}`;
  const change = (patch) => editing.change(trait, patch);

  // After a failed save, focus the first invalid field, else the alert.
  const failures = row.failures;
  useEffect(() => {
    if (!failures) return;
    const el = panelRef.current?.querySelector('[aria-invalid="true"]') ?? panelRef.current?.querySelector('[role="alert"]');
    if (el && typeof el.focus === "function") el.focus();
  }, [failures]);

  const save = async () => {
    if (await editing.save(trait)) {
      onToggle(false);
      toggleRef.current?.focus();
    }
  };
  const cancel = () => {
    editing.cancel(trait);
    onToggle(false);
    toggleRef.current?.focus();
  };

  if (trait.type === "text") {
    return (
      <Box>
        <Divider sx={{ my: 1 }} />
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <StatusChip trait={trait} />
          <Button
            startIcon={<InfoOutlinedIcon />}
            onClick={() => setInfoOpen((o) => !o)}
            aria-expanded={infoOpen}
            aria-controls={panelId}
            sx={{ minHeight: 44 }}
          >
            Why no target?
          </Button>
        </Box>
        {infoOpen && <Alert id={panelId} severity="info" sx={{ mt: 0.5 }}>{TEXT_INFO}</Alert>}
      </Box>
    );
  }

  const ranked = isRankedType(trait.type);
  return (
    <Box>
      <Divider sx={{ my: 1 }} />
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <StatusChip trait={trait} />
        {dirty && <UnsavedChip />}
      </Box>
      {targetLine(trait) && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{targetLine(trait)}</Typography>}
      <Button
        ref={toggleRef}
        onClick={() => onToggle(!open)}
        aria-expanded={open}
        aria-controls={panelId}
        endIcon={open ? <ExpandLessIcon /> : <ExpandMoreIcon />}
        sx={{ minHeight: 44, width: "100%", justifyContent: "space-between", mt: 0.5 }}
        aria-label={`${open ? "Hide target" : "Set target"} for ${trait.name}`}
      >
        {open ? "Hide target" : "Set target"}
      </Button>
      <Collapse in={open} timeout="auto" id={panelId}>
        <Box ref={panelRef} role="group" aria-label={`Target for ${trait.name}`} sx={{ display: "grid", gap: 2, pt: 1, pb: 0.5 }}>
          {row.error && <Alert severity="error" role="alert" tabIndex={-1}>{row.error}</Alert>}

          {ranked && (
            <Box>
              <FieldLabel id={`${idPrefix}-dir-label`}>Better when</FieldLabel>
              <Segmented
                labelledBy={`${idPrefix}-dir-label`}
                options={directionOptions(trait)}
                value={draft.direction}
                onChange={(v) => change({ direction: v })}
                disabled={row.saving}
              />
              {draft.direction === "none" && (
                <Alert severity="warning" sx={{ mt: 1 }}>No direction yet. Until you pick one this trait can’t take part.</Alert>
              )}
            </Box>
          )}

          {trait.type === "category" && (
            <Box>
              <FieldLabel htmlFor={`${idPrefix}-wanted`}>{`Wanted ${trait.name}`}</FieldLabel>
              <WantedSelect id={`${idPrefix}-wanted`} trait={trait} draft={draft} onChange={change} label={`Wanted ${trait.name}`} describedBy={`${idPrefix}-wanted-help`} />
              <FormHelperText id={`${idPrefix}-wanted-help`} sx={{ mx: 0 }}>The wanted one gets full marks. Any other gets 0.</FormHelperText>
            </Box>
          )}

          <Box>
            <FieldLabel id={`${idPrefix}-weight-label`}>How much it counts</FieldLabel>
            <Segmented labelledBy={`${idPrefix}-weight-label`} options={weightOptions} value={draft.weight} onChange={(v) => change({ weight: v })} disabled={row.saving} />
            <Typography variant="caption" color="text.secondary">0 ignores it, 5 counts the most.</Typography>
          </Box>

          <Box>
            <FieldLabel>Cut plants (optional)</FieldLabel>
            <Box>
              <CutFields
                trait={trait}
                draft={draft}
                onChange={change}
                onBlur={() => editing.touch(trait)}
                validation={validation}
                row={row}
                idPrefix={idPrefix}
                disabled={row.saving}
              />
            </Box>
          </Box>

          <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, gap: 1 }}>
            <NeedsSignalButton
              variant="contained"
              onClick={save}
              disabled={!dirty || row.saving}
              startIcon={row.saving ? <CircularProgress size={16} color="inherit" /> : null}
              sx={{ minHeight: 44, flex: { sm: 1 } }}
            >
              {row.saving ? "Saving…" : "Save target"}
            </NeedsSignalButton>
            <Button onClick={cancel} disabled={row.saving} sx={{ minHeight: 44 }}>Cancel</Button>
          </Box>
        </Box>
      </Collapse>
    </Box>
  );
}
