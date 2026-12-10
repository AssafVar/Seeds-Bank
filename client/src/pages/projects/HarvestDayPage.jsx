import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import ArrowBackOutlinedIcon from "@mui/icons-material/ArrowBackOutlined";
import CloseIcon from "@mui/icons-material/Close";
import TaskAltOutlinedIcon from "@mui/icons-material/TaskAltOutlined";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import GrassOutlinedIcon from "@mui/icons-material/GrassOutlined";
import HarvestRow from "../../components/inventory/HarvestRow.jsx";
import SowSheet from "../../components/inventory/SowSheet.jsx";
import Toast, { useToast } from "../../components/common/Toast.jsx";
import useAuth from "../../hooks/useAuth";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { describeInventoryLoadError, describeSeedError, localToday } from "../../libs/seeds";
import { HARVEST_ROWS, harvestKey, isLotRow, planHarvestSave, savedToast } from "../../libs/sowing";
import { getSeedLot, getSeedLots, setSeedCounts } from "../../services/serverCalls";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";
import { srOnlySx } from "../../styles/selectionStyle";

const RETRY_WAIT = 5000;
const draftKey = (projectId) => `harvestDay:${projectId}`;
const nf = (n) => Number(n).toLocaleString();
const plural = (n, one, many) => `${nf(n)} ${n === 1 ? one : many}`;
const toCountQuery = { status: "toCount", pageSize: HARVEST_ROWS, sort: "harvest" };

function readDraft(projectId) {
  try {
    const raw = JSON.parse(window.sessionStorage.getItem(draftKey(projectId)) ?? "{}");
    return raw && typeof raw === "object" ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "string")) : {};
  } catch {
    return {};
  }
}
function writeDraft(projectId, entries) {
  try {
    const filled = Object.fromEntries(Object.entries(entries).filter(([, v]) => v.trim() !== ""));
    if (Object.keys(filled).length === 0) window.sessionStorage.removeItem(draftKey(projectId));
    else window.sessionStorage.setItem(draftKey(projectId), JSON.stringify(filled));
  } catch {
    // Storage can be full or blocked; the page still works.
  }
}

// /app/projects/:projectId/inventory/harvest-day: count many harvests at once.
export default function HarvestDayPage() {
  const { projectId } = useParams();
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const navigate = useNavigate();
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const today = localToday();
  const inventoryPath = `/app/projects/${encodeURIComponent(projectId)}/inventory`;
  const linesPath = `/app/projects/${encodeURIComponent(projectId)}/lines`;
  const [load, setLoad] = useState({ status: "loading", rows: [], total: 0, anyRows: true, anySeed: false });
  const [tick, setTick] = useState(0);
  const [entries, setEntries] = useState({});
  const [rowState, setRowState] = useState({});
  const [harvestDate, setHarvestDate] = useState(today);
  const [saving, setSaving] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [alert, setAlert] = useState(null);
  const [restored, setRestored] = useState(false);
  const [card, setCard] = useState(null);
  const [leaving, setLeaving] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [polite, setPolite] = useState("");
  const { toast, showToast, closeToast } = useToast();
  const inputs = useRef({});
  const cardRef = useRef(null);
  const savingRef = useRef(false);
  const ready = useRef(false);
  const focused = useRef(false);
  const coolTimer = useRef(null);
  useDocumentTitle("Harvest day");
  useEffect(() => () => clearTimeout(coolTimer.current), []);

  const fetchRows = useCallback(async () => {
    const res = await getSeedLots(userId, projectId, toCountQuery);
    return { rows: res.items ?? [], total: res.totalCount ?? (res.items ?? []).length };
  }, [userId, projectId]);

  // ---- load ----
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const { rows, total } = await fetchRows();
        let anyRows = true;
        let anySeed = false;
        if (rows.length === 0) {
          const [all, seed] = await Promise.all([getSeedLots(userId, projectId, { pageSize: 1 }), getSeedLots(userId, projectId, { status: "hasSeed", pageSize: 1 })]);
          anyRows = (all.totalCount ?? 0) > 0;
          anySeed = (seed.totalCount ?? 0) > 0;
        }
        if (!live) return;
        if (!ready.current) {
          const keys = new Set(rows.map(harvestKey));
          const draft = Object.fromEntries(Object.entries(readDraft(projectId)).filter(([k, v]) => keys.has(k) && v.trim() !== ""));
          if (Object.keys(draft).length > 0) {
            setEntries(draft);
            setRestored(true);
          }
          ready.current = true;
          setPolite(`${plural(total, "lot", "lots")} to count`);
        }
        setLoad({ status: "ready", rows, total, anyRows, anySeed });
      } catch (err) {
        if (live) setLoad((l) => ({ ...l, status: "error", error: err }));
      }
    })();
    return () => {
      live = false;
    };
  }, [userId, projectId, tick, fetchRows]);

  // After a save, focus moves to the "Counts saved" card.
  useEffect(() => {
    if (card && !saving) cardRef.current?.focus();
  }, [card, saving, load.rows]);

  // ---- the draft ----
  useEffect(() => {
    if (!ready.current) return undefined;
    const t = setTimeout(() => writeDraft(projectId, entries), 300);
    return () => clearTimeout(t);
  }, [entries, projectId, load.status]);

  const rows = load.rows;
  const filled = useMemo(() => rows.filter((r) => (entries[harvestKey(r)] ?? "").trim() !== "" && rowState[harvestKey(r)]?.kind !== "gone"), [rows, entries, rowState]);
  const dirty = filled.length > 0;
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // The first empty field gets focus once the rows are there.
  useEffect(() => {
    if (load.status !== "ready" || focused.current || rows.length === 0) return;
    focused.current = true;
    const first = rows.find((r) => (entries[harvestKey(r)] ?? "") === "") ?? rows[0];
    inputs.current[harvestKey(first)]?.focus();
  }, [load.status, rows, entries]);

  const hasPollinationRows = rows.some((r) => !isLotRow(r));

  // ---- typing ----
  const change = (key, value) => {
    setRestored(false);
    setEntries((e) => ({ ...e, [key]: value }));
    setRowState((s) => {
      if (!s[key] || s[key].kind === "gone") return s;
      const { [key]: _drop, ...rest } = s;
      return rest;
    });
    setAlert((a) => (a?.clearOnEdit ? null : a));
  };
  const focusFrom = (index, dir) => {
    for (let i = index + dir; i >= 0 && i < rows.length; i += dir) {
      const el = inputs.current[harvestKey(rows[i])];
      if (el && !el.disabled) {
        el.focus();
        return;
      }
    }
  };
  const keyDown = (index) => (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      focusFrom(index, e.shiftKey ? -1 : 1);
    } else if (e.key === "ArrowDown" && !phone) {
      e.preventDefault();
      focusFrom(index, 1);
    } else if (e.key === "ArrowUp" && !phone) {
      e.preventDefault();
      focusFrom(index, -1);
    }
  };

  // ---- saving ----
  const finishSave = (res, sent) => {
    const saved = res.items ?? [];
    const seeds = saved.reduce((n, l) => n + (l.seedCount ?? 0), 0) || sent.total;
    const count = saved.length || sent.items.length;
    setEntries({});
    setRowState({});
    setAlert(null);
    setRestored(false);
    writeDraft(projectId, {});
    const sowable = saved.filter((l) => (l.remaining ?? 0) > 0 && l.becomes);
    setCard({ seeds, lots: sowable });
    showToast(savedToast(count, seeds));
    setPolite(`Saved ${plural(count, "count", "counts")}`);
    setTick((n) => n + 1);
  };

  const lookupLatest = useCallback(
    async (row, freshRows) => {
      if (isLotRow(row)) {
        const hit = freshRows?.find((r) => r.lotId === row.lotId);
        if (hit) return hit;
        try {
          return (await getSeedLot(userId, projectId, row.lotId)) ?? "gone";
        } catch (err) {
          return describeSeedError(err).kind === "not-found" ? "gone" : null;
        }
      }
      const hit = freshRows?.find((r) => r.pollinationId === row.pollinationId && isLotRow(r));
      if (hit) return hit;
      try {
        const res = await getSeedLots(userId, projectId, { pollinationId: row.pollinationId, pageSize: 1 });
        const first = (res.items ?? [])[0];
        return first && isLotRow(first) ? first : first ?? null;
      } catch {
        return null;
      }
    },
    [userId, projectId]
  );

  const conflict = async (sent, entriesNow, named) => {
    let fresh;
    try {
      fresh = await fetchRows();
    } catch {
      setAlert({ severity: "error", message: "Could not save. Check your connection and try again. Nothing was saved.", retry: true });
      return;
    }
    const flagged = {};
    const dropped = new Set();
    let already = 0;
    const lookups = await Promise.all(
      sent.keys.map((key, i) => {
        const row = rows.find((r) => harvestKey(r) === key);
        return i < 25 || i === named ? lookupLatest(row, fresh.rows) : Promise.resolve(undefined);
      })
    );
    sent.keys.forEach((key, i) => {
      const row = rows.find((r) => harvestKey(r) === key);
      const latest = lookups[i];
      const typed = Number(entriesNow[key]);
      if (latest === "gone") flagged[key] = { kind: "gone" };
      else if (latest === undefined || latest === null) flagged[key] = { kind: "changed", latest: null };
      else if (isLotRow(latest) && latest.seedCount === typed && (!isLotRow(row) || latest.version !== row.version)) {
        dropped.add(key);
        already += 1;
      } else if (!isLotRow(row) ? isLotRow(latest) : latest.version !== row.version) flagged[key] = { kind: "changed", latest };
      else if (i === named) flagged[key] = { kind: "changed", latest };
    });
    const seen = new Set();
    const nextRows = [];
    for (const r of rows) {
      const key = harvestKey(r);
      seen.add(key);
      if (dropped.has(key)) continue;
      if (flagged[key]) nextRows.push(r);
      else {
        const f = fresh.rows.find((x) => harvestKey(x) === key);
        if (f) nextRows.push(f);
      }
    }
    const claimed = new Set(Object.values(flagged).map((f) => (f.latest ? harvestKey(f.latest) : null)));
    for (const f of fresh.rows) if (!seen.has(harvestKey(f)) && !claimed.has(harvestKey(f))) nextRows.push(f);
    setLoad((l) => ({ ...l, rows: nextRows, total: fresh.total }));
    setEntries((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !dropped.has(k))));
    setRowState(flagged);
    const changed = Object.values(flagged).filter((f) => f.kind === "changed").length;
    const gone = Object.values(flagged).filter((f) => f.kind === "gone").length;
    if (changed + gone > 0) {
      const parts = [];
      if (changed) parts.push(`${plural(changed, "lot was", "lots were")} changed somewhere else.`);
      if (gone) parts.push(`${plural(gone, "lot was", "lots were")} removed elsewhere.`);
      setAlert({ severity: "warning", message: `${parts.join(" ")} Nothing was saved.` });
    } else if (already > 0) {
      setAlert({ severity: "info", message: "Those counts were already saved. Nothing new was saved. Save again for the rest." });
    }
    if (already > 0) showToast(already === 1 ? "1 count was already saved." : `${nf(already)} counts were already saved.`);
  };

  const failSave = async (err, sent, entriesNow) => {
    const e = describeSeedError(err);
    const named = e.index !== null && e.index !== undefined ? e.index : null;
    const namedKey = named !== null ? sent.keys[named] : null;
    if (e.kind === "rate") {
      setCooling(true);
      clearTimeout(coolTimer.current);
      coolTimer.current = setTimeout(() => setCooling(false), RETRY_WAIT);
      setAlert({ severity: "warning", message: "Too many requests. Wait a few seconds, then try again. Nothing was saved.", retry: true });
    } else if (e.kind === "forbidden") {
      setAlert({ severity: "error", message: "You do not have permission to change this project." });
    } else if (e.status === 409 && (e.code === "version_conflict" || e.code === "already_harvested")) {
      await conflict(sent, entriesNow, named);
    } else if (namedKey && (e.status === 404 || e.code === "lot_not_found" || e.code === "pollination_not_found")) {
      setRowState({ [namedKey]: { kind: "gone" } });
      setAlert({ severity: "warning", message: "1 lot was removed elsewhere. Nothing was saved." });
      setTick((n) => n + 1);
    } else if (e.code === "below_sown" && namedKey) {
      setRowState({ [namedKey]: { kind: "error", message: "Seed from this lot was already sown, so the count cannot be lower." } });
      setAlert({ severity: "error", message: "Fix 1 row before saving.", clearOnEdit: true });
    } else if (e.kind === "validation" && namedKey) {
      setRowState({ [namedKey]: { kind: "error", message: e.message } });
      setAlert({ severity: "error", message: "Fix 1 row before saving.", clearOnEdit: true });
    } else if (e.kind === "network") {
      setAlert({ severity: "error", message: "Could not save. Check your connection and try again. Nothing was saved.", retry: true });
    } else {
      setAlert({ severity: "error", message: e.message });
    }
  };

  const save = async () => {
    if (savingRef.current) return;
    const skip = Object.fromEntries(Object.entries(rowState).filter(([, v]) => v.kind === "gone").map(([k]) => [k, true]));
    const plan = planHarvestSave({ rows, entries, harvestDate, today, skip });
    const bad = Object.keys(plan.errors);
    if (bad.length > 0) {
      setRowState((s) => ({ ...s, ...Object.fromEntries(bad.map((k) => [k, { kind: "error", message: plan.errors[k] }])) }));
      setAlert({ severity: "error", message: `Fix ${plural(bad.length, "row", "rows")} before saving.`, clearOnEdit: true });
      const firstRow = rows.find((r) => plan.errors[harvestKey(r)]);
      if (firstRow) inputs.current[harvestKey(firstRow)]?.focus();
      return;
    }
    if (plan.items.length === 0) return;
    savingRef.current = true;
    setSaving(true);
    setAlert(null);
    setRowState((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v.kind === "gone")));
    const sent = { items: plan.items, keys: plan.sentKeys, total: plan.total };
    const entriesNow = entries;
    try {
      const res = await setSeedCounts(userId, projectId, plan.items);
      finishSave(res ?? {}, sent);
    } catch (err) {
      await failSave(err, sent, entriesNow);
    }
    savingRef.current = false;
    setSaving(false);
  };

  const takeLatest = async (row) => {
    const key = harvestKey(row);
    const state = rowState[key];
    let latest = state?.latest;
    if (!latest) latest = await lookupLatest(row, null);
    const { [key]: _drop, ...rest } = rowState;
    if (latest === "gone") {
      setRowState({ ...rest, [key]: { kind: "gone" } });
      return;
    }
    if (!latest) {
      setAlert({ severity: "error", message: "Could not load the latest. Check your connection and try again." });
      return;
    }
    const nk = harvestKey(latest);
    setLoad((l) => ({ ...l, rows: l.rows.map((r) => (harvestKey(r) === key ? latest : r)) }));
    setEntries((e) => {
      const { [key]: text, ...others } = e;
      return text === undefined ? e : { ...others, [nk]: text };
    });
    setRowState(rest);
  };

  const leave = () => {
    if (dirty) setLeaving(true);
    else navigate(inventoryPath);
  };

  // ---- views ----
  const seedsReady = card?.seeds ?? 0;
  const failedLoad = load.status === "error" ? describeInventoryLoadError(load.error) : null;
  let body;
  if (load.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading harvest day" sx={{ display: "grid", gap: 1.5 }}>
        {Array.from({ length: phone ? 4 : 6 }).map((_, i) => <Skeleton key={i} variant="rounded" height={phone ? 120 : 56} />)}
      </Box>
    );
  } else if (failedLoad) {
    body = (
      <Alert severity={failedLoad.kind === "rate" ? "warning" : "error"} role="alert" action={failedLoad.kind === "forbidden" ? null : <Button color="inherit" onClick={() => setTick((n) => n + 1)} sx={{ minHeight: 44 }}>Try again</Button>}>
        {failedLoad.message}
      </Alert>
    );
  } else if (rows.length === 0) {
    const none = !load.anyRows;
    body = (
      <Paper variant="outlined" sx={{ p: { xs: 2, sm: 4 }, borderRadius: 4, display: "grid", gap: 1, justifyItems: "center", textAlign: "center" }}>
        <Box sx={{ width: 64, height: 64, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "action.hover" }}>
          {none ? <Inventory2OutlinedIcon color="primary" sx={{ fontSize: 36 }} aria-hidden="true" /> : <TaskAltOutlinedIcon color="primary" sx={{ fontSize: 36 }} aria-hidden="true" />}
        </Box>
        <Typography component="h3" variant="h5" sx={{ fontWeight: 700 }}>{none ? "No seed yet" : "Nothing to count"}</Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 480 }}>
          {none ? "Mark a kept plant selfed on the Select page. When the fruit is ripe, come back here to count the seeds." : "Every harvest has a seed count."}
        </Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", justifyContent: "center" }}>
          {none ? (
            <Button variant="contained" component={RouterLink} to={linesPath} sx={{ minHeight: 44 }}>Go to Lines & populations</Button>
          ) : (
            <>
              {load.anySeed && <Button variant="contained" startIcon={<GrassOutlinedIcon />} onClick={() => setSheet({ mode: "pick", lots: [] })} sx={{ minHeight: 44 }}>Sow seed</Button>}
              <Button variant="outlined" component={RouterLink} to={inventoryPath} sx={{ minHeight: 44 }}>Back to Inventory</Button>
            </>
          )}
        </Box>
      </Paper>
    );
  } else {
    const list = rows.map((r, i) => {
      const key = harvestKey(r);
      return (
        <HarvestRow
          key={key}
          id={`harvest-${key}`}
          row={r}
          phone={phone}
          value={entries[key] ?? ""}
          state={rowState[key]}
          busy={saving}
          inputRef={(el) => {
            if (el) inputs.current[key] = el;
            else delete inputs.current[key];
          }}
          onChange={(v) => change(key, v)}
          onKeyDown={keyDown(i)}
          onLatest={() => takeLatest(r)}
        />
      );
    });
    body = phone ? (
      <Box component="ul" aria-label="Lots to count" aria-busy={saving} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5 }}>{list}</Box>
    ) : (
      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
        <TableContainer>
          <Table aria-busy={saving}>
            <caption style={srOnlySx}>Lots to count</caption>
            <TableHead>
              <TableRow>
                <TableCell component="th" scope="col">Parent</TableCell>
                <TableCell component="th" scope="col">Pollinated</TableCell>
                <TableCell component="th" scope="col">Harvested</TableCell>
                <TableCell component="th" scope="col" sx={{ textAlign: "right" }}>Seeds counted</TableCell>
                <TableCell component="th" scope="col">Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>{list}</TableBody>
          </Table>
        </TableContainer>
      </Paper>
    );
  }

  const showBar = load.status === "ready" && rows.length > 0;
  const seedsEntered = filled.reduce((n, r) => n + (Number(entries[harvestKey(r)]) || 0), 0);
  const saveLabel = saving ? "Saving…" : `Save ${filled.length === 1 ? "1 count" : `${nf(filled.length)} counts`}`;
  return (
    <Box sx={{ display: "grid", gap: 2, minWidth: 0, pb: showBar ? 12 : 0 }} aria-busy={saving}>
      <Box>
        <Button startIcon={<ArrowBackOutlinedIcon />} onClick={leave} sx={{ minHeight: 44 }}>Back to Inventory</Button>
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
        <Typography component="h2" variant="h5" sx={{ fontWeight: 700 }}>Harvest day</Typography>
        {load.status === "ready" && rows.length > 0 && <Chip label={`${nf(load.total)} to count`} size="small" variant="outlined" />}
      </Box>
      <Typography color="text.secondary" sx={{ mt: -1 }}>Enter the seeds you counted. Leave a row empty to count it later.</Typography>

      {card && (
        <Paper ref={cardRef} tabIndex={-1} variant="outlined" role="status" sx={{ p: 1.5, borderRadius: 3, outline: "none", display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap" }}>
          <Box sx={{ flex: 1, minWidth: 220, display: "grid", gap: 1 }}>
            <Typography sx={{ fontWeight: 700 }}>{`Counts saved. ${nf(seedsReady)} ${seedsReady === 1 ? "seed is" : "seeds are"} ready to sow.`}</Typography>
            <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
              {card.lots.length > 0 && <Button variant="contained" startIcon={<GrassOutlinedIcon />} onClick={() => setSheet({ mode: "pick", lots: card.lots })} sx={{ minHeight: 44 }}>Sow these seeds</Button>}
              <Button variant="outlined" component={RouterLink} to={inventoryPath} sx={{ minHeight: 44 }}>Back to Inventory</Button>
            </Box>
          </Box>
          <IconButton aria-label="Dismiss" onClick={() => setCard(null)} sx={{ width: 44, height: 44 }}><CloseIcon /></IconButton>
        </Paper>
      )}

      {restored && (
        <Alert severity="info" onClose={() => setRestored(false)} closeText="Dismiss">Your unsaved counts were restored.</Alert>
      )}
      {alert && (
        <Alert
          severity={alert.severity}
          role="alert"
          action={alert.retry ? <Button color="inherit" onClick={save} disabled={saving || cooling} sx={{ minHeight: 44 }}>Try again</Button> : null}
        >
          {alert.message}
        </Alert>
      )}
      {load.status === "ready" && rows.length > 0 && load.total > rows.length && (
        <Typography variant="body2" color="text.secondary">{`Showing the first ${nf(rows.length)} of ${nf(load.total)}. Save these and the rest appear.`}</Typography>
      )}
      {hasPollinationRows && (
        <TextField
          type="date"
          label="Harvest date"
          value={harvestDate}
          onChange={(e) => setHarvestDate(e.target.value)}
          InputLabelProps={{ shrink: true }}
          inputProps={{ max: today }}
          helperText="Used for lots that have no harvest date yet."
          disabled={saving}
          sx={{ maxWidth: 280, "& .MuiInputBase-root": { minHeight: 44 } }}
        />
      )}

      {body}

      {showBar && (
        <Box
          sx={{
            position: { xs: "fixed", sm: "sticky" },
            left: { xs: 0, sm: "auto" },
            right: { xs: 0, sm: "auto" },
            bottom: { xs: `calc(${BOTTOM_NAV_HEIGHT}px + env(safe-area-inset-bottom))`, sm: 0 },
            zIndex: (t) => t.zIndex.appBar,
            bgcolor: "background.paper",
            borderTop: 1,
            borderColor: "divider",
            px: 2,
            py: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 1,
          }}
        >
          <Typography variant="body2" aria-live="polite">{`${nf(filled.length)} of ${nf(rows.length)} entered`}</Typography>
          <Button
            variant="contained"
            onClick={save}
            disabled={filled.length === 0 || saving || cooling}
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : null}
            title={seedsEntered ? `${nf(seedsEntered)} seeds` : undefined}
            sx={{ minHeight: 44 }}
          >
            {saveLabel}
          </Button>
        </Box>
      )}

      <Dialog open={leaving} onClose={() => setLeaving(false)} aria-labelledby="leave-title">
        <DialogTitle id="leave-title">Leave without saving?</DialogTitle>
        <DialogContent>
          <DialogContentText>{`You entered ${plural(filled.length, "count", "counts")} that ${filled.length === 1 ? "is" : "are"} not saved. They are kept on this device until you save or clear them.`}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => navigate(inventoryPath)} sx={{ minHeight: 44 }}>Leave</Button>
          <Button variant="contained" autoFocus onClick={() => setLeaving(false)} sx={{ minHeight: 44 }}>Keep counting</Button>
        </DialogActions>
      </Dialog>

      {sheet && (
        <SowSheet
          mode="pick"
          preselected={sheet.lots}
          userId={userId}
          projectId={projectId}
          harvestDayPath={`${inventoryPath}/harvest-day`}
          linesPath={linesPath}
          hasUncounted={rows.length > 0}
          onClose={() => setSheet(null)}
          onSowed={(sowing) => {
            setSheet(null);
            navigate(inventoryPath, { state: { sowed: sowing } });
          }}
        />
      )}

      <Box role="status" sx={srOnlySx}>{polite}</Box>
      <Toast toast={toast} onClose={closeToast} lift={phone ? (sheet ? 76 : showBar ? 64 : 0) : 0} />
    </Box>
  );
}
