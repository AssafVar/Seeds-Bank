import React, { useEffect, useRef } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import { visuallyHidden } from "@mui/utils";
import { isDirty, isRankedType, noTargetsYet, validateDraft, weightShares } from "../../libs/targets";
import { typeName } from "../../libs/traits";
import { CutFields, NativeSelect, Segmented, StatusChip, UnsavedChip, WantedSelect, weightOptions } from "./TargetFields.jsx";

const dirLabel = (trait, id) => {
  if (id === "higher") return trait.type === "boolean" ? "Yes is better" : "Higher is better";
  if (id === "lower") return trait.type === "boolean" ? "No is better" : "Lower is better";
  return "Not ranked";
};

function Row({ trait, editing, share, focusRef }) {
  const draft = editing.draftFor(trait);
  const row = editing.rowOf(trait.id);
  const validation = validateDraft(trait, draft);
  const dirty = isDirty(trait, draft);
  const id = `grid-${trait.id}`;
  const change = (patch) => editing.change(trait, patch);
  const text = trait.type === "text";
  const cellSx = { verticalAlign: "top", borderBottom: row.error ? 0 : undefined };

  return (
    <>
      <TableRow hover>
        <TableCell sx={{ ...cellSx, borderLeft: 4, borderLeftColor: dirty ? "primary.main" : "transparent", minWidth: 160, maxWidth: 220 }}>
          <Typography
            ref={focusRef}
            tabIndex={-1}
            title={trait.name}
            sx={{ fontWeight: 600, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", wordBreak: "break-word", outline: "none", "&:focus-visible": { outline: 2, outlineStyle: "solid", outlineColor: "primary.main" } }}
          >
            {trait.name}
          </Typography>
          <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap", mt: 0.5 }}>
            <Chip size="small" variant="outlined" label={typeName(trait.type)} />
            <StatusChip trait={trait} />
            {dirty && <UnsavedChip />}
          </Box>
        </TableCell>
        <TableCell sx={{ ...cellSx, minWidth: 170 }}>
          {text && <Typography variant="body2" color="text.secondary" sx={{ pt: 1.25 }}>Notes only</Typography>}
          {isRankedType(trait.type) && (
            <NativeSelect id={`${id}-dir`} label={`Better when, ${trait.name}`} value={draft.direction} onChange={(v) => change({ direction: v })} disabled={row.saving}>
              {["higher", "lower", "none"].map((d) => (
                <option key={d} value={d}>{dirLabel(trait, d)}</option>
              ))}
            </NativeSelect>
          )}
          {trait.type === "category" && <WantedSelect id={`${id}-wanted`} trait={trait} draft={draft} onChange={change} label={`Wanted value, ${trait.name}`} />}
        </TableCell>
        <TableCell sx={{ ...cellSx, minWidth: 330 }}>
          {!text && (
            <Segmented ariaLabel={`How much it counts, ${trait.name}`} options={weightOptions} value={draft.weight} onChange={(v) => change({ weight: v })} disabled={row.saving} fill={false} />
          )}
        </TableCell>
        <TableCell sx={{ ...cellSx, whiteSpace: "nowrap", position: "relative" }}>
          <Typography sx={{ pt: 1.25 }}>
            <Box component="span" sx={visuallyHidden}>{dirty ? "Share of the ranking: unsaved" : "Share of the ranking: "}</Box>
            {dirty || share === null || share === undefined ? "–" : `${share}%`}
          </Typography>
        </TableCell>
        <TableCell sx={{ ...cellSx, minWidth: 230 }}>
          {!text && (
            <CutFields trait={trait} draft={draft} onChange={change} onBlur={() => editing.touch(trait)} validation={validation} row={row} idPrefix={id} compact disabled={row.saving} />
          )}
        </TableCell>
      </TableRow>
      {row.error && (
        <TableRow>
          <TableCell colSpan={5} sx={{ pt: 0, borderLeft: 4, borderLeftColor: "primary.main" }}>
            <Alert severity="error" role="alert" tabIndex={-1} id={`${id}-error`}>{row.error}</Alert>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

// The desktop "Targets" view: one row per active trait, drafts per row and a
// save bar for all unsaved rows.
export default function TargetsGrid({ traits, editing, focusRequest }) {
  const shares = weightShares(traits);
  const refs = useRef({});
  const dirty = editing.dirtyTraits;
  const savingAny = traits.some((t) => editing.rowOf(t.id).saving);

  useEffect(() => {
    if (focusRequest) refs.current[focusRequest.id]?.focus();
  }, [focusRequest]);

  // After a failed save, focus the first invalid field, else the row's alert.
  const failures = traits.reduce((n, t) => n + editing.rowOf(t.id).failures, 0);
  const wrapRef = useRef(null);
  useEffect(() => {
    if (!failures) return;
    const el = wrapRef.current?.querySelector('[aria-invalid="true"]') ?? wrapRef.current?.querySelector('[role="alert"]');
    if (el && typeof el.focus === "function") el.focus();
  }, [failures]);

  return (
    <Box ref={wrapRef}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Say what you want from each trait. Seeds-Bank uses this to rank the plants in each population.
      </Typography>
      {noTargetsYet(traits) && (
        <Alert severity="info" icon={false} sx={{ mb: 1 }}>Start with the trait that matters most. Set how much it counts, from 1 to 5.</Alert>
      )}
      <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 3, overflow: "auto" }}>
        <Table aria-label="Targets">
          <TableHead>
            <TableRow>
              <TableCell>Trait</TableCell>
              <TableCell>Better when / wanted</TableCell>
              <TableCell>How much it counts</TableCell>
              <TableCell>Share</TableCell>
              <TableCell>Cut plants</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {traits.map((t) => (
              <Row key={t.id} trait={t} editing={editing} share={shares[t.id]} focusRef={(el) => { refs.current[t.id] = el; }} />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {dirty.length > 0 && (
        <Paper variant="outlined" role="region" aria-label="Unsaved changes" sx={{ position: "sticky", bottom: 8, mt: 1.5, p: 1.5, display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", borderRadius: 3, zIndex: 2 }}>
          <Typography sx={{ flex: 1, fontWeight: 600 }}>{`${dirty.length} unsaved ${dirty.length === 1 ? "change" : "changes"}`}</Typography>
          <Button onClick={editing.discardAll} disabled={savingAny} sx={{ minHeight: 44 }}>Discard all</Button>
          <Button
            variant="contained"
            onClick={editing.saveAll}
            disabled={savingAny}
            startIcon={savingAny ? <CircularProgress size={16} color="inherit" /> : null}
            sx={{ minHeight: 44 }}
          >
            {savingAny ? "Saving…" : "Save changes"}
          </Button>
        </Paper>
      )}
    </Box>
  );
}
