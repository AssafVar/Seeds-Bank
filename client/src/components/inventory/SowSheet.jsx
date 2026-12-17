import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import CircularProgress from "@mui/material/CircularProgress";
import FormControlLabel from "@mui/material/FormControlLabel";
import FormControl from "@mui/material/FormControl";
import FormLabel from "@mui/material/FormLabel";
import LinearProgress from "@mui/material/LinearProgress";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import Skeleton from "@mui/material/Skeleton";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import { describeSeedError, localToday, parentLabel } from "../../libs/seeds";
import {
  LINE_NAME_RULE, SEASONS, SOW_MAX, buildPlan, defaultQty, groupByBecomes, lineOptions, lotsText, newRequestId, nextSeasonAndYear, planKey, preselect, previewKey,
  qtyNumber, seedlingsText, sowableRows, validateSowing,
} from "../../libs/sowing";
import { getFields, getSeedLot, getSeedLots, getSowingPreview, sow } from "../../services/serverCalls";
import { srOnlySx } from "../../styles/selectionStyle";
import SeedSheet, { stackedAction } from "../seeds/SeedSheet.jsx";
import SowPreviewGroup from "./SowPreviewGroup.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const RETRY_WAIT = 5000;
const LOT_CODES = ["over_sown", "parent_removed", "lot_not_counted", "lot_not_found"];
const qtyInput = { inputMode: "numeric", autoComplete: "off" };
const fieldSx = { "& .MuiInputBase-root": { minHeight: 44 } };

const lotFix = (code) => {
  if (code === "parent_removed") return { text: "The plant this seed came from was removed, so the seed cannot be sown.", action: "remove" };
  if (code === "lot_not_counted") return { text: "Count the seed of this lot before sowing it.", action: "harvest" };
  if (code === "lot_not_found") return { text: "This lot was removed elsewhere.", action: "remove" };
  return { text: "", action: null };
};

// Sow seed: step 1 picks lots, quantities, season and place; step 2 shows what the
// server plans and confirms. mode "one" starts from a single row; "pick" from the list
// (`preselected` rows are ticked at their full count).
export default function SowSheet({ mode, row, preselected, userId, projectId, harvestDayPath, linesPath, hasUncounted, onClose, onSowed }) {
  const today = localToday();
  const initial = useMemo(() => nextSeasonAndYear(), []);
  const [picking, setPicking] = useState(mode === "pick");
  const [lots, setLots] = useState(mode === "one" ? { status: "ready", rows: [row], notListed: 0 } : { status: "loading", rows: [], notListed: 0 });
  const [selected, setSelected] = useState(() => (mode === "one" ? { [row.lotId]: String(defaultQty(row.remaining)) } : preselect(preselected ?? [])));
  const [search, setSearch] = useState("");
  const [season, setSeason] = useState(initial.season);
  const [year, setYear] = useState(String(initial.year));
  const [sownOn, setSownOn] = useState(today);
  const [fieldId, setFieldId] = useState("");
  const [fields, setFields] = useState({ status: "loading", items: [] });
  const [step, setStep] = useState(1);
  const [preview, setPreview] = useState({ status: "idle" });
  const [newLine, setNewLine] = useState(false);
  const [lineName, setLineName] = useState("");
  const [nameBlocked, setNameBlocked] = useState(false);
  const [lineError, setLineError] = useState("");
  const [lotProblems, setLotProblems] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [problem, setProblem] = useState(null);
  const [cooling, setCooling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listTick, setListTick] = useState(0);
  const [focusLot, setFocusLot] = useState(null);
  const busyRef = useRef(false);
  const cache = useRef(new Map());
  const previewSeq = useRef(0);
  const request = useRef({ key: "", id: "" });
  const baseLine = useRef("");
  const coolTimer = useRef(null);
  useEffect(() => () => clearTimeout(coolTimer.current), []);

  // ---- data ----
  useEffect(() => {
    let live = true;
    Promise.resolve(getFields(userId, projectId, 1, 100)).then(
      (res) => live && setFields(Array.isArray(res?.items) ? { status: "ready", items: res.items } : { status: "failed", items: [] }),
      () => live && setFields({ status: "failed", items: [] })
    );
    return () => {
      live = false;
    };
  }, [userId, projectId]);

  const start = useRef({ mode, row, preselected });
  useEffect(() => {
    const { mode: m, row: r, preselected: pre } = start.current;
    let live = true;
    if (!picking) {
      // One lot: only a refresh after "Only N seeds left" reads it again.
      if (m === "one" && listTick > 0) {
        Promise.resolve(getSeedLot(userId, projectId, r.lotId)).then((fresh) => live && fresh?.lotId && setLots((l) => ({ ...l, rows: [fresh] })), () => {});
      }
      return () => {
        live = false;
      };
    }
    getSeedLots(userId, projectId, { status: "hasSeed", pageSize: 200, sort: "remaining" })
      .then((res) => {
        if (!live) return;
        const all = res.items ?? [];
        const rows = sowableRows(all);
        const have = new Set(rows.map((x) => x.lotId));
        const extra = [...(pre ?? []), ...(m === "one" ? [r] : [])].filter((x) => sowableRows([x]).length && !have.has(x.lotId));
        setLots({ status: "ready", rows: [...rows, ...extra], notListed: Math.max(0, (res.totalCount ?? all.length) - rows.length) });
      })
      .catch((err) => live && setLots((l) => ({ ...l, status: "error", error: err })));
    return () => {
      live = false;
    };
  }, [picking, userId, projectId, listTick]);

  const picked = useMemo(() => lots.rows.filter((r) => selected[r.lotId] !== undefined).map((r) => ({ row: r, text: selected[r.lotId] })), [lots.rows, selected]);
  const validation = validateSowing({ picked, season, year, sownOn, today });
  const total = validation.total;
  const field = fields.items.find((f) => String(f.id) === String(fieldId));

  const plan = useMemo(
    () => buildPlan({ picked, season, year, sownOn, fieldId, startNewLine: newLine, newLineName: nameBlocked ? "" : lineName }),
    [picked, season, year, sownOn, fieldId, newLine, lineName, nameBlocked]
  );
  const options = newLine ? { kind: "pair" } : lineOptions(preview.data);
  const nameShown = !nameBlocked && (options.kind === "founder-one" || (options.kind === "pair" && newLine));
  const currentKey = previewKey(plan);
  const stale = step === 2 && preview.status === "ready" && preview.key !== currentKey;
  const nameError = nameShown && lineName.trim() && !LINE_NAME_RULE.test(lineName.trim()) ? "A line name can use letters, numbers, spaces and hyphens, up to 40 characters." : lineError;

  // ---- editing step 1 ----
  const touch = () => {
    setProblem(null);
    setCooling(false);
  };
  const toggle = (r, on) => {
    touch();
    setLotProblems((p) => {
      const { [r.lotId]: _gone, ...rest } = p;
      return rest;
    });
    setSelected((s) => {
      const { [r.lotId]: _drop, ...rest } = s;
      if (!on) return rest;
      const used = Object.entries(rest).reduce((n, [, t]) => n + (qtyNumber(t) ?? 0), 0);
      return { ...rest, [r.lotId]: String(defaultQty(r.remaining, used)) };
    });
  };
  const setQty = (r, text) => {
    touch();
    setLotProblems((p) => {
      const { [r.lotId]: _gone, ...rest } = p;
      return rest;
    });
    setSelected((s) => ({ ...s, [r.lotId]: text }));
  };
  const allOf = (r) => {
    const others = picked.filter((p) => p.row.lotId !== r.lotId).reduce((n, p) => n + (qtyNumber(p.text) ?? 0), 0);
    setQty(r, String(defaultQty(r.remaining, others)));
  };
  const selectGroup = (g) => {
    touch();
    setSelected((s) => {
      const next = { ...s };
      let used = Object.values(next).reduce((n, t) => n + (qtyNumber(t) ?? 0), 0);
      for (const r of g.rows) {
        if (next[r.lotId] !== undefined) continue;
        if (used >= SOW_MAX) break;
        const q = defaultQty(r.remaining, used);
        next[r.lotId] = String(q);
        used += q;
      }
      return next;
    });
  };
  const removeLot = (r) => {
    setSelected((s) => {
      const { [r.lotId]: _drop, ...rest } = s;
      return rest;
    });
    setLots((l) => ({ ...l, rows: l.rows.filter((x) => x.lotId !== r.lotId) }));
    setLotProblems((p) => {
      const { [r.lotId]: _gone, ...rest } = p;
      return rest;
    });
  };

  // ---- the preview ----
  const planError = useCallback(
    (err, phase, usedPlan) => {
      const e = describeSeedError(err);
      setBusy(false);
      busyRef.current = false;
      const lotId = e.index !== null && e.index !== undefined ? usedPlan.items[e.index]?.lotId : undefined;
      if (e.kind === "rate") {
        setCooling(true);
        clearTimeout(coolTimer.current);
        coolTimer.current = setTimeout(() => setCooling(false), RETRY_WAIT);
        setProblem({ severity: "warning", message: phase === "sow" ? "Too many requests. Wait a few seconds, then try again. Nothing was sown." : "Too many requests. Wait a few seconds, then try again.", retry: true });
      } else if (e.kind === "forbidden") {
        setProblem({ severity: "error", message: e.message });
      } else if (lotId !== undefined && (LOT_CODES.includes(e.code) || e.kind === "not-found")) {
        setLotProblems({ [lotId]: e.code === "over_sown" ? { text: e.message } : lotFix(LOT_CODES.includes(e.code) ? e.code : "lot_not_found") });
        setStep(1);
        setPreview({ status: "idle" });
        setFocusLot(lotId);
        if (e.code === "over_sown") setListTick((n) => n + 1);
      } else if (e.code === "line_name_taken") {
        setLineError("A line with this name exists. Pick another name.");
      } else if (e.code === "invalid_line_name") {
        setLineError("A line name can use letters, numbers, spaces and hyphens, up to 40 characters.");
      } else if (e.field === "newLineName" || e.code === "newLineName") {
        setNameBlocked(true);
        setLineName("");
        setLineError("");
        setProblem({ severity: "info", message: "These seeds start one new line per pair of parents. Leave the name blank, or sow one pair of parents at a time." });
      } else if (e.field === "items" && e.status === 400) {
        setStep(1);
        setProblem({ severity: "error", message: "A sowing makes at most 1,000 seedlings." });
      } else if (["season", "year", "sownOn", "fieldId"].includes(e.field)) {
        setStep(1);
        setFieldErrors({ [e.field]: e.message });
      } else if (e.code === "quota_exceeded") {
        setProblem({ severity: "error", message: e.message, quota: true });
      } else if (e.code === "batch_mismatch") {
        request.current = { key: "", id: "" };
        setStep(1);
        setPreview({ status: "idle" });
        setProblem({ severity: "error", message: "That request was already used for a different sowing. Check the seed numbers and sow again." });
      } else if (e.code === "write_conflict") {
        setProblem({ severity: "warning", message: "Someone else changed this project at the same moment. Try again.", retry: true });
      } else if (phase === "preview") {
        setPreview({ status: "error" });
        setProblem({ severity: "error", message: "Could not check what these seeds become.", retry: true });
      } else {
        setProblem({ severity: "error", message: "Could not sow. Check your connection and try again. Nothing was sown.", retry: true });
      }
    },
    []
  );

  const loadPreview = useCallback(
    (usedPlan) => {
      const key = previewKey(usedPlan);
      const hit = cache.current.get(key);
      setProblem(null);
      if (hit) {
        setPreview({ status: "ready", data: hit, key });
        return;
      }
      const mine = ++previewSeq.current;
      setPreview({ status: "loading", key });
      getSowingPreview(userId, projectId, usedPlan).then(
        (data) => {
          if (mine !== previewSeq.current) return;
          cache.current.set(key, data);
          setPreview({ status: "ready", data, key });
        },
        (err) => {
          if (mine === previewSeq.current) planError(err, "preview", usedPlan);
        }
      );
    },
    [userId, projectId, planError]
  );

  // A line option that changes the plan asks again. It is the only thing that does while step 2 is open.
  const chooseNewLine = (on) => {
    if (on === newLine) return;
    setNewLine(on);
    setLineError("");
    const next = buildPlan({ picked, season, year, sownOn, fieldId, startNewLine: on, newLineName: on && !nameBlocked ? lineName : "" });
    loadPreview(next);
  };

  // The tags depend on the line name, so a changed name asks again once typing settles.
  useEffect(() => {
    if (step !== 2 || preview.status !== "ready" || preview.key === currentKey || nameError || busyRef.current) return undefined;
    const t = setTimeout(() => loadPreview(plan), 700);
    return () => clearTimeout(t);
  }, [step, preview.status, preview.key, currentKey, nameError, plan, loadPreview]);

  const next = () => {
    if (!validation.ok || busy) return;
    setFieldErrors({});
    setStep(2);
    loadPreview(plan);
  };
  const back = () => {
    setStep(1);
    setProblem(null);
  };

  // ---- the sowing ----
  const confirm = async () => {
    if (busyRef.current || preview.status !== "ready" || stale || nameError) return;
    const key = planKey(plan);
    if (request.current.key !== key) request.current = { key, id: newRequestId() };
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const sowing = await sow(userId, projectId, { ...plan, clientRequestId: request.current.id });
      busyRef.current = false;
      onSowed(sowing);
    } catch (err) {
      planError(err, "sow", plan);
    }
  };

  useEffect(() => {
    if (focusLot === null || step !== 1) return;
    const el = document.getElementById(`sow-qty-${focusLot}`);
    if (el) {
      el.focus();
      setFocusLot(null);
    }
  }, [focusLot, step, lots.rows, selected]);

  // ---- views ----
  const needle = search.trim().toLowerCase();
  const listed = lots.rows.filter((r) => !needle || parentLabel(r).toLowerCase().includes(needle));
  const groups = groupByBecomes(listed);
  const over = total > SOW_MAX;
  const noSeed = picking && lots.status === "ready" && lots.rows.length === 0;

  const lotQuantity = (r) => {
    const text = selected[r.lotId] ?? "";
    const err = validation.lotErrors[r.lotId];
    const lp = lotProblems[r.lotId];
    const message = lp?.text || err;
    return (
      <Box sx={{ display: "grid", gap: 0.5, pl: { xs: 0, sm: 4 } }}>
        <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap" }}>
          <TextField
            id={`sow-qty-${r.lotId}`}
            label="Seeds to sow"
            value={text}
            onChange={(e) => setQty(r, e.target.value)}
            onFocus={(e) => e.target.select()}
            autoFocus={mode === "one" && !picking}
            error={Boolean(message)}
            helperText={message ? <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}><ErrorOutlineIcon fontSize="inherit" aria-hidden="true" />{message}</Box> : `of ${r.remaining.toLocaleString()} left`}
            FormHelperTextProps={{ role: message ? "alert" : undefined }}
            inputProps={{ ...qtyInput, "aria-invalid": Boolean(message) }}
            InputProps={{ sx: { fontSize: { xs: 24, sm: 16 }, minHeight: 44 } }}
            disabled={busy}
            sx={{ flex: "1 1 160px", maxWidth: 240 }}
          />
          <Button onClick={() => allOf(r)} disabled={busy} sx={{ minHeight: 44, mt: { xs: 0, sm: 0.25 } }}>{`All ${Math.min(r.remaining, SOW_MAX).toLocaleString()}`}</Button>
          {lp?.action === "remove" && <Button color="inherit" variant="outlined" onClick={() => removeLot(r)} sx={{ minHeight: 44 }}>Remove this lot</Button>}
          {lp?.action === "harvest" && <Button color="inherit" variant="outlined" component={RouterLink} to={harvestDayPath} sx={{ minHeight: 44 }}>Go to Harvest day</Button>}
        </Box>
      </Box>
    );
  };

  let lotsBody;
  if (lots.status === "loading") {
    lotsBody = (
      <Box role="status" aria-label="Loading seed lots" sx={{ display: "grid", gap: 1 }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={56} />)}
      </Box>
    );
  } else if (lots.status === "error") {
    const forbidden = describeSeedError(lots.error).kind === "forbidden";
    lotsBody = (
      <Alert severity="error" role="alert" sx={stackedAction} action={forbidden ? null : <Button color="inherit" size="small" onClick={() => { setLots({ status: "loading", rows: [], notListed: 0 }); setListTick((n) => n + 1); }} sx={{ minHeight: 44 }}>Try again</Button>}>
        {forbidden ? "You do not have permission to see this project's seed." : "Could not load your seed lots. Check your connection and try again."}
      </Alert>
    );
  } else if (noSeed) {
    lotsBody = (
      <Box sx={{ display: "grid", gap: 1, justifyItems: "start" }}>
        <Typography>No seed is ready to sow.</Typography>
        {hasUncounted ? <Button variant="contained" component={RouterLink} to={harvestDayPath} sx={{ minHeight: 44 }}>Go to Harvest day</Button> : <Button variant="outlined" onClick={onClose} sx={{ minHeight: 44 }}>Close</Button>}
      </Box>
    );
  } else if (!picking) {
    const one = lots.rows[0] ?? row;
    lotsBody = (
      <Box sx={{ display: "grid", gap: 1.5 }}>
        <Box sx={{ display: "grid", gap: 0.25 }}>
          <Typography sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{parentLabel(one)}</Typography>
          <Typography variant="body2" color="text.secondary">{`Becomes ${one.becomes.label} · Generation ${one.becomes.generation}`}</Typography>
          <Typography variant="body2" color="text.secondary">{`${one.remaining.toLocaleString()} left`}</Typography>
        </Box>
        {lotQuantity(one)}
        <Box><Button onClick={() => setPicking(true)} sx={{ minHeight: 44 }}>Add more lots</Button></Box>
      </Box>
    );
  } else {
    lotsBody = (
      <Box sx={{ display: "grid", gap: 1.5 }}>
        {lots.rows.length > 8 && (
          <TextField label="Search by plant tag" size="small" value={search} onChange={(e) => setSearch(e.target.value)} inputProps={{ maxLength: 100 }} sx={fieldSx} fullWidth />
        )}
        {groups.map((g) => (
          <Box key={g.label} component="section" aria-label={`Becomes ${g.label}`} sx={{ display: "grid", gap: 0.5 }}>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
              <Typography component="h3" variant="subtitle2" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{`Becomes ${g.label} · ${lotsText(g.rows.length)} · ${g.seeds.toLocaleString()} seeds`}</Typography>
              <Button size="small" onClick={() => selectGroup(g)} disabled={busy} aria-label={`Select all lots that become ${g.label}`} sx={{ minHeight: 44 }}>Select all</Button>
            </Box>
            {g.rows.map((r) => {
              const on = selected[r.lotId] !== undefined;
              return (
                <Box key={r.lotId} sx={{ display: "grid", gap: 0.5 }}>
                  <FormControlLabel
                    sx={{ minHeight: 56, m: 0, alignItems: "center", "& .MuiCheckbox-root": { width: 44, height: 44 }, "& .MuiFormControlLabel-label": { overflowWrap: "anywhere" } }}
                    control={<Checkbox checked={on} onChange={(e) => toggle(r, e.target.checked)} disabled={busy} />}
                    label={`${parentLabel(r)} · ${r.remaining.toLocaleString()} left`}
                  />
                  {on && lotQuantity(r)}
                </Box>
              );
            })}
          </Box>
        ))}
        {listed.length === 0 && needle && <Typography color="text.secondary">No lot matches that tag.</Typography>}
        {lots.notListed > 0 && <Typography variant="caption" color="text.secondary">{`${lotsText(lots.notListed)} ${lots.notListed === 1 ? "is" : "are"} not listed: ${lots.notListed === 1 ? "it is" : "they are"} used up or a parent was removed.`}</Typography>}
      </Box>
    );
  }

  const fieldFailed = fields.status === "failed";
  const placeFields = (
    <Box sx={{ display: "grid", gap: 2 }}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "1fr 1fr" }, gap: 2 }}>
        <TextField select label="Season" value={season} onChange={(e) => { setSeason(e.target.value); touch(); }} SelectProps={{ native: true }} error={Boolean(fieldErrors.season)} helperText={fieldErrors.season} disabled={busy} sx={fieldSx}>
          {SEASONS.map((s) => <option key={s} value={s}>{s}</option>)}
        </TextField>
        <TextField label="Year" value={year} onChange={(e) => { setYear(e.target.value); touch(); }} inputProps={{ ...qtyInput, maxLength: 4 }} error={Boolean(fieldErrors.year)} helperText={fieldErrors.year} disabled={busy} sx={fieldSx} />
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ mt: -1 }}>Next season by default. All seedlings of this sowing get this season.</Typography>
      <TextField
        type="date" label="Sown on" value={sownOn} onChange={(e) => { setSownOn(e.target.value); touch(); }} InputLabelProps={{ shrink: true }} inputProps={{ max: today }}
        error={Boolean(fieldErrors.sownOn)} helperText={fieldErrors.sownOn || "The day the seeds go in the ground or tray."} disabled={busy} sx={fieldSx} fullWidth
      />
      <TextField
        select label="Field (optional)" value={fieldId} onChange={(e) => { setFieldId(e.target.value); touch(); }} SelectProps={{ native: true }} InputLabelProps={{ shrink: true }}
        disabled={busy || fieldFailed || fields.status === "loading"} helperText={fieldFailed ? "Could not load fields. You can set one later." : fieldErrors.fieldId} error={Boolean(fieldErrors.fieldId)} sx={fieldSx} fullWidth
      >
        <option value="">No field yet</option>
        {fields.items.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </TextField>
    </Box>
  );

  const reasons = [...validation.problems, ...(Object.keys(validation.lotErrors).length ? [Object.values(validation.lotErrors)[0]] : [])];
  const step1 = (
    <>
      {lotsBody}
      {!noSeed && lots.status === "ready" && placeFields}
      {!noSeed && lots.status === "ready" && (
        <Box sx={{ position: "sticky", bottom: -16, mx: -2, mt: 1, px: 2, py: 1, bgcolor: "background.paper", borderTop: 1, borderColor: "divider", display: "grid", gap: 0.5 }}>
          <Typography sx={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 0.5 }} color={over ? "error" : "text.primary"}>
            {over && <ErrorOutlineIcon fontSize="small" aria-hidden="true" />}
            {`${lotsText(picked.length)} · ${seedlingsText(total)}`}
          </Typography>
          <LinearProgress variant="determinate" color={over ? "error" : "primary"} value={Math.min(100, (total / SOW_MAX) * 100)} aria-label="Seedlings of 1,000 allowed" aria-valuetext={`${total.toLocaleString()} of 1,000 seedlings`} />
          {reasons.map((m) => <Typography key={m} variant="caption" color={over ? "error" : "text.secondary"} role={over ? "alert" : undefined}>{m}</Typography>)}
        </Box>
      )}
    </>
  );

  // ---- step 2 ----
  const data = preview.data;
  const summary = `${seedlingsText(total)} from ${lotsText(picked.length)} · ${season} ${year}${field ? ` · Field ${field.name}` : ""}`;
  const linesBlock = (data || newLine) && (
    <Box component="section" aria-label="Lines" sx={{ display: "grid", gap: 1 }}>
      {options.kind === "founder-one" || options.kind === "founder-many" ? (
        <>
          <Typography variant="body2">Each founder plant starts its own line, as S1.</Typography>
          {options.kind === "founder-many" && <Typography variant="body2" color="text.secondary">Lines are named automatically. You can rename them later in Lines & populations.</Typography>}
        </>
      ) : options.kind === "pair" ? (
        <FormControl>
          <FormLabel id="sow-line-label">Which line?</FormLabel>
          <RadioGroup aria-labelledby="sow-line-label" value={newLine ? "new" : "stay"} onChange={(e) => chooseNewLine(e.target.value === "new")}>
            <FormControlLabel value="stay" control={<Radio />} label={`Stay in line ${baseLine.current || options.lineName || "of the parents"} (default)`} disabled={busy} sx={{ minHeight: 44 }} />
            <FormControlLabel value="new" control={<Radio />} label="Start a new line from these seedlings" disabled={busy} sx={{ minHeight: 44 }} />
          </RadioGroup>
        </FormControl>
      ) : (
        <Typography variant="body2" color="text.secondary">To start a new line, sow one pair of parents at a time.</Typography>
      )}
      {nameShown && (
        <TextField
          label="New line name (optional)" value={lineName} onChange={(e) => { setLineName(e.target.value); setLineError(""); }}
          onBlur={() => { if (stale && !nameError) loadPreview(plan); }}
          error={Boolean(nameError)} helperText={nameError || "Leave empty to use the plant's name."} FormHelperTextProps={{ role: nameError ? "alert" : undefined }}
          inputProps={{ maxLength: 100, "aria-invalid": Boolean(nameError) }} disabled={busy} sx={fieldSx} fullWidth
        />
      )}
    </Box>
  );
  if (data && !newLine && data.groups?.length && data.groups.every((g) => !g.startsNewLine)) baseLine.current = data.groups[0].lineName;

  const step2 = (
    <>
      <Typography sx={{ overflowWrap: "anywhere" }}>{summary}</Typography>
      {preview.status === "loading" && (
        <Box role="status" aria-label="Checking what these seeds become" sx={{ display: "grid", gap: 1 }}>
          <Skeleton variant="rounded" height={120} />
        </Box>
      )}
      {preview.status === "ready" && data.groups.length > 1 && (
        <Alert severity="info">{`These seeds become ${data.groups.length} populations. ${data.groups.every((g) => g.startsNewLine) ? "Each plant starts its own line, so each gets its own population." : "Their parents are in different lines or generations, so each group gets its own population."}`}</Alert>
      )}
      {preview.status === "ready" && (
        <Box component="ul" aria-label="Populations" sx={{ m: 0, p: 0, display: "grid", gap: 1 }}>
          {data.groups.map((g, i) => <SowPreviewGroup key={`${g.label}-${i}`} group={g} items={data.items} />)}
        </Box>
      )}
      {linesBlock}
      <Typography variant="caption" color="text.secondary">You can undo this until a seedling has data. Undone tags are not reused.</Typography>
    </>
  );

  const alert = problem && (
    <Alert
      severity={problem.severity}
      role="alert"
      sx={stackedAction}
      action={
        problem.retry ? (
          <Button color="inherit" size="small" disabled={cooling || busy} onClick={step === 2 && preview.status !== "ready" ? () => loadPreview(plan) : confirm} sx={{ minHeight: 44 }}>Try again</Button>
        ) : problem.quota ? (
          <Button color="inherit" size="small" component={RouterLink} to={linesPath} sx={{ minHeight: 44 }}>Open Lines & populations</Button>
        ) : null
      }
    >
      {problem.message}
    </Alert>
  );

  const stepText = step === 1 ? "Step 1 of 2: choose seeds" : "Step 2 of 2";
  const sowLabel = `Sow ${total.toLocaleString()} ${total === 1 ? "seed" : "seeds"}`;
  return (
    <SeedSheet
      open
      titleId="sow-sheet-title"
      title={step === 1 ? "Sow seed" : "Check before you sow"}
      subtitle={stepText}
      busy={busy}
      width={640}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        if (step === 1) next();
        else confirm();
      }}
      actions={
        step === 1 ? (
          <>
            <Button onClick={onClose} sx={{ minHeight: 44 }}>Cancel</Button>
            <Button type="submit" variant="contained" disabled={!validation.ok || lots.status !== "ready" || noSeed} sx={{ minHeight: 44 }}>Next</Button>
          </>
        ) : (
          <>
            <Button onClick={back} disabled={busy} sx={{ minHeight: 44 }}>Back</Button>
            <NeedsSignalButton type="submit" variant="contained" disabled={busy || preview.status !== "ready" || stale || Boolean(nameError)} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null} sx={{ minHeight: 44 }}>
              {busy ? "Sowing…" : sowLabel}
            </NeedsSignalButton>
          </>
        )
      }
    >
      <Box role="status" sx={srOnlySx}>{`${stepText}${total ? `. Total ${total.toLocaleString()} of 1,000 seedlings` : ""}`}</Box>
      {alert}
      {step === 1 ? step1 : step2}
    </SeedSheet>
  );
}
