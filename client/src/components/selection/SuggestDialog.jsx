import React, { useCallback, useEffect, useMemo, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControl from "@mui/material/FormControl";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormLabel from "@mui/material/FormLabel";
import IconButton from "@mui/material/IconButton";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Skeleton from "@mui/material/Skeleton";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import CloseIcon from "@mui/icons-material/Close";
import { bulkDecisions, getPopulationRanking } from "../../services/serverCalls";
import {
  SUGGEST_PAGE, bulkItems, decisionLabel, describeBulkError, describeLoadError, missingText, parseSuggestNumber, roundScore, suggestSelection,
} from "../../libs/selection";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const FIELD_LABEL = { count: "How many plants", percent: "Percent of ranked plants" };

// Preview only: nothing is saved until Apply. It reads the whole rank order
// once (one request per 500 ranked plants) and works from that.
export default function SuggestDialog({ open, userId, projectId, populationId, onClose, onApplied }) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down("sm"));
  const [load, setLoad] = useState({ status: "loading", ranked: [], error: "" });
  const [mode, setMode] = useState("count");
  const [text, setText] = useState("10");
  const [includeDecided, setIncludeDecided] = useState(false);
  const [unticked, setUnticked] = useState(() => new Set());
  const [apply, setApply] = useState({ busy: false, error: "" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoad({ status: "loading", ranked: [], error: "" });
    setApply({ busy: false, error: "" });
    setUnticked(new Set());
    setIncludeDecided(false);
    setMode("count");
    (async () => {
      try {
        const base = { pageSize: SUGGEST_PAGE, list: "ranked", sort: "rank", decision: "any" };
        const first = await getPopulationRanking(userId, projectId, populationId, { ...base, page: 1, includeOrder: true });
        let items = [...(first.items?.items ?? [])];
        for (let page = 2; items.length < first.rankedCount && page <= 20; page += 1) {
          const next = await getPopulationRanking(userId, projectId, populationId, { ...base, page });
          const more = next.items?.items ?? [];
          if (more.length === 0) break;
          items = items.concat(more);
        }
        const order = first.rankedPlantIds;
        if (Array.isArray(order)) {
          const at = new Map(order.map((id, i) => [id, i]));
          items.sort((a, b) => (at.get(a.plantId) ?? 1e9) - (at.get(b.plantId) ?? 1e9));
        }
        if (cancelled) return;
        setText(String(Math.min(10, Math.max(1, items.length))));
        setLoad({ status: "ready", ranked: items, error: "" });
      } catch (err) {
        if (!cancelled) setLoad({ status: "error", ranked: [], error: describeLoadError(err).message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, userId, projectId, populationId, attempt]);

  const rankedCount = load.ranked.length;
  const parsed = parseSuggestNumber(text, mode, rankedCount);
  const selection = useMemo(
    () => (parsed.value === null ? null : suggestSelection(load.ranked, { mode, value: parsed.value, includeDecided })),
    [load.ranked, mode, parsed.value, includeDecided]
  );
  const ticked = useMemo(() => (selection ? selection.included.filter((i) => !unticked.has(i.plantId)) : []), [selection, unticked]);
  const k = ticked.length;

  const changeMode = (e) => {
    const next = e.target.value;
    setMode(next);
    setText(next === "percent" ? "10" : String(Math.min(10, Math.max(1, rankedCount))));
    setUnticked(new Set());
  };

  const toggle = (id) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const doApply = useCallback(async () => {
    setApply({ busy: true, error: "" });
    try {
      await bulkDecisions(userId, projectId, populationId, { items: bulkItems(ticked.map((i) => i.plantId), "keep") });
      setApply({ busy: false, error: "" });
      onApplied({ count: ticked.length, changes: ticked.map((i) => ({ plantId: i.plantId, prev: i.decision?.decision ?? null })) });
    } catch (err) {
      setApply({ busy: false, error: describeBulkError(err) });
    }
  }, [userId, projectId, populationId, ticked, onApplied]);

  let summary = "";
  if (selection) {
    summary = `${k} ${k === 1 ? "plant" : "plants"} will be marked Keep.`;
    if (includeDecided) {
      const c = ticked.filter((i) => i.decision).length;
      if (c > 0) summary += ` ${c} of them change from another decision.`;
    } else if (selection.decidedSkipped > 0) {
      summary += ` ${selection.decidedSkipped} skipped because you already decided them.`;
    }
  }
  const nothing = selection && selection.included.length === 0 && !includeDecided && selection.decidedSkipped > 0;
  const busy = apply.busy;

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullScreen={fullScreen} fullWidth maxWidth="md" aria-labelledby="suggest-title">
      <DialogTitle id="suggest-title" sx={{ display: "flex", alignItems: "center", pr: 1 }}>
        <Box component="span" sx={{ flex: 1 }}>Suggest the best plants</Box>
        <IconButton aria-label="Close" onClick={onClose} disabled={busy} sx={{ width: 44, height: 44 }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      <DialogContent dividers sx={{ display: "grid", gap: 1, alignContent: "start" }}>
        {load.status === "loading" && (
          <Box role="status" aria-label="Loading" sx={{ display: "grid", gap: 1 }}>
            <Skeleton variant="rounded" height={48} />
            <Skeleton variant="rounded" height={48} />
            <Skeleton variant="rounded" height={160} />
          </Box>
        )}
        {load.status === "error" && (
          <Alert severity="error" action={<Button color="inherit" onClick={() => setAttempt((n) => n + 1)} sx={{ minHeight: 44 }}>Retry</Button>}>
            {load.error}
          </Alert>
        )}
        {load.status === "ready" && rankedCount === 0 && <Typography>There are no ranked plants to suggest from.</Typography>}
        {load.status === "ready" && rankedCount > 0 && (
          <>
            <Typography variant="body2" color="text.secondary">These plants will be marked Keep. Cut plants are never included.</Typography>
            <FormControl disabled={busy}>
              <FormLabel id="suggest-pick" sx={{ fontSize: 13 }}>Pick the best</FormLabel>
              <RadioGroup row aria-labelledby="suggest-pick" value={mode} onChange={changeMode}>
                <FormControlLabel value="count" control={<Radio size="small" />} label="Top number of plants" sx={{ minHeight: 44, mr: 2 }} />
                <FormControlLabel value="percent" control={<Radio size="small" />} label="Top share of plants" sx={{ minHeight: 44 }} />
              </RadioGroup>
            </FormControl>
            <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", columnGap: 2 }}>
              <TextField
                label={FIELD_LABEL[mode]}
                value={text}
                disabled={busy}
                onChange={(e) => {
                  setText(e.target.value);
                  setUnticked(new Set());
                }}
                error={Boolean(parsed.error)}
                helperText={parsed.error || undefined}
                inputProps={{ inputMode: "numeric" }}
                size="small"
                sx={{ width: 220, "& .MuiInputBase-root": { minHeight: 44 } }}
              />
              <FormControlLabel
                disabled={busy}
                control={<Checkbox checked={includeDecided} onChange={(e) => { setIncludeDecided(e.target.checked); setUnticked(new Set()); }} sx={{ width: 44, height: 44 }} />}
                label="Also change plants I already decided"
                sx={{ minHeight: 44 }}
              />
            </Box>

            {selection && (
              <>
                <Typography role="status" sx={{ fontWeight: 600 }}>{summary}</Typography>
                {nothing && (
                  <Typography variant="body2" color="text.secondary">
                    {`Nothing to apply: every plant in the top ${selection.n} is already decided. Tick “Also change plants I already decided” to include them.`}
                  </Typography>
                )}
                {selection.included.length > 0 && (
                  <Box sx={{ display: "flex", gap: 1 }}>
                    <Button size="small" disabled={busy} onClick={() => setUnticked(new Set())} sx={{ minHeight: 44 }}>Select all</Button>
                    <Button size="small" disabled={busy} onClick={() => setUnticked(new Set(selection.included.map((i) => i.plantId)))} sx={{ minHeight: 44 }}>Select none</Button>
                  </Box>
                )}
                <Box component="ul" aria-label="Plants to mark Keep" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 0.5 }}>
                  {selection.included.map((i) => (
                    <Box component="li" key={i.plantId} sx={{ display: "flex", alignItems: "center", gap: 1, minHeight: 44, flexWrap: "wrap" }}>
                      <Checkbox
                        checked={!unticked.has(i.plantId)}
                        disabled={busy}
                        onChange={() => toggle(i.plantId)}
                        inputProps={{ "aria-label": `Mark ${i.tag} as Keep` }}
                        sx={{ width: 44, height: 44 }}
                      />
                      <Typography sx={{ width: 40, fontWeight: 700 }}>{`#${i.rank}`}</Typography>
                      <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere", flex: 1, minWidth: 100 }}>{i.tag}</Typography>
                      {roundScore(i.score) !== null && <Typography variant="body2">{`Score ${roundScore(i.score)}`}</Typography>}
                      {i.incomplete && <Typography variant="body2" color="text.secondary">{missingText(i.missing)}</Typography>}
                      {i.decision && <Typography variant="body2" color="text.secondary">{`Now ${decisionLabel(i.decision.decision)}, will change to Keep`}</Typography>}
                    </Box>
                  ))}
                </Box>
                {selection.skipped.length > 0 && (
                  <Box>
                    <Typography component="h3" variant="subtitle2" sx={{ mb: 0.5 }}>Skipped</Typography>
                    <Box component="ul" aria-label="Skipped plants" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 0.5, color: "text.secondary" }}>
                      {selection.skipped.map((i) => (
                        <Box component="li" key={i.plantId} sx={{ display: "flex", alignItems: "center", gap: 1, minHeight: 36, flexWrap: "wrap" }}>
                          <Typography variant="body2" sx={{ width: 40, fontWeight: 700 }}>{`#${i.rank}`}</Typography>
                          <Typography variant="body2" sx={{ flex: 1, overflowWrap: "anywhere", minWidth: 100 }}>{i.tag}</Typography>
                          <Typography variant="body2">{`Already ${decisionLabel(i.decision.decision)}`}</Typography>
                        </Box>
                      ))}
                    </Box>
                  </Box>
                )}
              </>
            )}
            {apply.error && <Alert severity="error" role="alert">{apply.error}</Alert>}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Button onClick={onClose} disabled={busy} sx={{ minHeight: 44 }}>Cancel</Button>
        <NeedsSignalButton
          variant="contained"
          disabled={busy || load.status !== "ready" || !selection || k === 0}
          onClick={doApply}
          startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
          sx={{ minHeight: 48 }}
        >
          {busy ? "Applying…" : `Apply to ${k} ${k === 1 ? "plant" : "plants"}`}
        </NeedsSignalButton>
      </DialogActions>
    </Dialog>
  );
}
