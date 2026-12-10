import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import ClearIcon from "@mui/icons-material/Clear";
import FilterAltOutlinedIcon from "@mui/icons-material/FilterAltOutlined";
import GrassOutlinedIcon from "@mui/icons-material/GrassOutlined";
import Inventory2OutlinedIcon from "@mui/icons-material/Inventory2Outlined";
import Toast, { useToast } from "../common/Toast.jsx";
import useAuth from "../../hooks/useAuth";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import usePagedList from "../../hooks/usePagedList";
import {
  INVENTORY_ROWS, SORT_OPTIONS, STATUS_CHIPS, STRIP_MAX, describeInventoryLoadError, groupSeedStrip, inventorySearch, lotsLabel, parseInventoryParams,
} from "../../libs/seeds";
import { sowToast, undoneToast } from "../../libs/sowing";
import { getSeedLots } from "../../services/serverCalls";
import { srOnlySx } from "../../styles/selectionStyle";
import DeleteDialog from "./DeleteDialog.jsx";
import LotSheet from "./LotSheet.jsx";
import PollinationSheet from "./PollinationSheet.jsx";
import SeedLotCard from "./SeedLotCard.jsx";
import SeedLotsTable from "./SeedLotsTable.jsx";
import HarvestBanner from "./HarvestBanner.jsx";
import SeedStrip from "./SeedStrip.jsx";
import SowResultCard from "./SowResultCard.jsx";
import SowSheet from "./SowSheet.jsx";
import SowingHistorySheet from "./SowingHistorySheet.jsx";
import UndoSowingDialog from "./UndoSowingDialog.jsx";
import { linesUrl, runUndo } from "./undoSowingFlow";

const PHONE_STEP = 25;

// /app/projects/:projectId/inventory: every pollination and seed lot of the
// project, the seed strip, and the harvest forms.
export default function InventorySection() {
  const { projectId } = useParams();
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useMemo(() => parseInventoryParams(searchParams), [searchParams]);
  const [rowsPerPage, setRowsPerPage] = useState(INVENTORY_ROWS[0]);
  const [qInput, setQInput] = useState(params.q);
  const [sheet, setSheet] = useState(null);
  const [strip, setStrip] = useState({ status: "loading" });
  const [stripTick, setStripTick] = useState(0);
  const [polite, setPolite] = useState("");
  const [result, setResult] = useState(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { toast, showToast, closeToast } = useToast();
  const headingRef = useRef(null);
  const opener = useRef(null);
  const pushedQ = useRef(params.q);
  const announce = useRef(false);
  const afterWrite = useRef(false);
  useDocumentTitle("Inventory");

  const setParams = useCallback(
    (patch) => {
      announce.current = true;
      setSearchParams(inventorySearch({ ...params, page: 1, ...patch }), { replace: true });
    },
    [params, setSearchParams]
  );

  // ---- the list ----
  const fetchPage = useCallback(
    async (page, size) => {
      const res = await getSeedLots(userId, projectId, { page, pageSize: size, q: params.q, status: params.status, plantId: params.plantId, sort: params.sort });
      return { items: res.items ?? [], total: res.totalCount ?? 0 };
    },
    [userId, projectId, params.q, params.status, params.plantId, params.sort]
  );
  const list = usePagedList({
    fetchPage,
    identity: `${userId}|${projectId}`,
    paramsKey: `${params.q}|${params.status}|${params.plantId}|${params.sort}`,
    append: isMobile,
    page: params.page,
    pageSize: rowsPerPage,
  });
  const { items, total } = list;

  // ---- the strip: three reads, never blocks the list ----
  useEffect(() => {
    let live = true;
    Promise.all([
      getSeedLots(userId, projectId, { status: "hasSeed", pageSize: STRIP_MAX, sort: "remaining" }),
      getSeedLots(userId, projectId, { status: "countLater", pageSize: 1 }),
      getSeedLots(userId, projectId, { status: "notHarvested", pageSize: 1 }),
    ])
      .then(([a, b, c]) => {
        if (live) setStrip({ status: "ready", data: groupSeedStrip(a.items ?? [], a.totalCount ?? 0), hasSeed: a.totalCount ?? 0, countLater: b.totalCount ?? 0, notHarvested: c.totalCount ?? 0 });
      })
      .catch(() => {
        if (live) setStrip({ status: "failed" });
      });
    return () => {
      live = false;
    };
  }, [userId, projectId, stripTick]);

  // ---- search box ----
  useEffect(() => {
    if (params.q !== pushedQ.current) {
      pushedQ.current = params.q;
      setQInput(params.q);
    }
  }, [params.q]);
  useEffect(() => {
    const text = qInput.trim();
    if (text === pushedQ.current) return undefined;
    const t = setTimeout(() => {
      pushedQ.current = text;
      setParams({ q: text });
    }, 300);
    return () => clearTimeout(t);
  }, [qInput, setParams]);

  // A page past the end (rows were deleted) goes to the last page.
  useEffect(() => {
    if (!isMobile && list.status === "ready" && !list.refreshing && items.length === 0 && total > 0 && params.page > 1) {
      setParams({ page: Math.max(1, Math.ceil(total / rowsPerPage)) });
    }
  }, [isMobile, list.status, list.refreshing, items.length, total, params.page, rowsPerPage, setParams]);

  // The result count is announced after a filter change; focus goes to the heading when a saved row left the page.
  useEffect(() => {
    if (list.status !== "ready" || list.refreshing) return;
    if (announce.current) {
      announce.current = false;
      setPolite(lotsLabel(total));
    }
    if (afterWrite.current) {
      afterWrite.current = false;
      if (!opener.current || !document.body.contains(opener.current) || document.activeElement === document.body) headingRef.current?.focus();
    }
  }, [list.status, list.refreshing, total]);

  const refreshAll = () => {
    list.reload();
    setStripTick((n) => n + 1);
  };
  const finish = (message) => {
    setSheet(null);
    afterWrite.current = true;
    refreshAll();
    showToast(message);
  };
  const open = (type, mode) => (row, el, focusCount) => {
    opener.current = el ?? null;
    setSheet({ type, mode, row, focusCount: Boolean(focusCount) });
  };
  const actions = {
    onAdd: open("lot", "add"),
    onEdit: open("lot", "edit"),
    onAnother: open("lot", "another"),
    onPollination: open("pollination"),
    onDelete: open("delete"),
    onSow: open("sow", "one"),
    onHistory: open("history"),
  };
  const harvestDayPath = `/app/projects/${encodeURIComponent(projectId)}/inventory/harvest-day`;
  const linesPath = `/app/projects/${encodeURIComponent(projectId)}/lines`;

  // ---- sowing: the toast, the result card and the undo ----
  const undoNow = async (sowing) => {
    const r = await runUndo(userId, projectId, sowing.id);
    if (r.ok) {
      setResult((c) => (c?.id === sowing.id ? null : c));
      refreshAll();
      showToast(r.gone ? r.message : undoneToast(sowing));
    } else if (r.blocked) {
      showToast(r.message, "error", { label: "Open Lines", onClick: () => navigate(linesUrl(projectId, sowing)) });
    } else {
      showToast(r.message, "error");
    }
  };
  const sowed = (sowing) => {
    setSheet(null);
    setResult(sowing);
    afterWrite.current = true;
    refreshAll();
    showToast(sowToast(sowing), "success", sowing.canUndo ? { label: "Undo", onClick: () => undoNow(sowing) } : null);
  };
  // Back from Harvest day after a sowing.
  const sowedRef = useRef(sowed);
  sowedRef.current = sowed;
  const arrived = location.state?.sowed;
  useEffect(() => {
    if (!arrived) return;
    navigate(`${location.pathname}${location.search}`, { replace: true, state: null });
    sowedRef.current(arrived);
  }, [arrived, navigate, location.pathname, location.search]);
  const showAll = () => setParams({ status: "all", q: "", plantId: "" });

  // ---- what to show ----
  const projectEmpty = list.status === "ready" && params.status === "all" && !params.q && !params.plantId && total === 0;
  const plantTag = params.plantId
    ? (() => {
        const hit = items.find((r) => r.mother?.plantId === params.plantId || r.father?.plantId === params.plantId);
        const p = hit?.mother?.plantId === params.plantId ? hit.mother : hit?.father;
        return p?.tag ? `Plant ${p.tag}` : "One plant";
      })()
    : "";
  const count = (id) => {
    if (strip.status === "failed" || !["hasSeed", "countLater", "notHarvested"].includes(id)) return "";
    if (strip.status === "loading") return " …";
    return ` ${strip[id].toLocaleString()}`;
  };
  const from = isMobile ? (items.length ? 1 : 0) : (params.page - 1) * rowsPerPage + (items.length ? 1 : 0);
  const to = isMobile ? items.length : (params.page - 1) * rowsPerPage + items.length;
  const remaining = Math.max(0, total - items.length);

  let body;
  if (list.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading seed lots" sx={{ display: "grid", gap: 1.5 }}>
        {Array.from({ length: isMobile ? 4 : 6 }).map((_, i) => (
          <Skeleton key={i} variant="rounded" height={isMobile ? 140 : 52} />
        ))}
      </Box>
    );
  } else if (list.status === "error") {
    const e = describeInventoryLoadError(list.error);
    body = (
      <Alert severity={e.kind === "rate" ? "warning" : "error"} action={e.kind === "forbidden" ? null : <Button color="inherit" onClick={list.retry} sx={{ minHeight: 44 }}>Try again</Button>}>
        {e.message}
      </Alert>
    );
  } else if (projectEmpty) {
    body = (
      <Paper variant="outlined" sx={{ p: { xs: 2, sm: 4 }, borderRadius: 4, display: "grid", gap: 1, justifyItems: "center", textAlign: "center" }}>
        <Box sx={{ width: 64, height: 64, borderRadius: "50%", display: "grid", placeItems: "center", bgcolor: "action.hover" }}>
          <Inventory2OutlinedIcon color="primary" sx={{ fontSize: 36 }} aria-hidden="true" />
        </Box>
        <Typography component="h3" variant="h5" sx={{ fontWeight: 700 }}>No seed yet</Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 480 }}>Mark a kept plant selfed on the Select page. When the fruit is ripe, add the seed count here.</Typography>
        <Button variant="contained" component={RouterLink} to={`/app/projects/${encodeURIComponent(projectId)}/lines`} sx={{ minHeight: 44 }}>Go to Lines & populations</Button>
      </Paper>
    );
  } else if (items.length === 0 && total === 0) {
    body = (
      <Paper variant="outlined" sx={{ p: 3, borderRadius: 3, display: "grid", gap: 1, justifyItems: "start" }}>
        <Typography component="h3" variant="h6" sx={{ fontWeight: 700 }}>No lots match.</Typography>
        <Button variant="contained" onClick={showAll} sx={{ minHeight: 44 }}>Show all lots</Button>
      </Paper>
    );
  } else {
    body = (
      <>
        {isMobile ? (
          <Box component="ul" aria-label="Seed lots" aria-busy={list.refreshing} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, opacity: list.refreshing ? 0.6 : 1 }}>
            {items.map((row) => (
              <SeedLotCard key={`${row.pollinationId}-${row.lotId ?? "none"}`} row={row} actions={actions} />
            ))}
          </Box>
        ) : (
          <SeedLotsTable
            items={items}
            actions={actions}
            page={params.page}
            rowsPerPage={rowsPerPage}
            total={total}
            onPage={(p) => {
              announce.current = true;
              setParams({ page: p });
            }}
            onRowsPerPage={(n) => {
              setRowsPerPage(n);
              setParams({ page: 1 });
            }}
            busy={list.refreshing}
          />
        )}
        {isMobile && remaining > 0 && (
          <Box sx={{ display: "grid", gap: 1, justifyItems: "center" }}>
            <Button variant="outlined" fullWidth disabled={list.loadingMore} onClick={list.loadMore} sx={{ minHeight: 48 }}>
              {`Show ${Math.min(PHONE_STEP, remaining)} more (${remaining.toLocaleString()} left)`}
            </Button>
            {list.moreError && <Alert severity="error" sx={{ width: "100%" }}>Could not load more lots. Check your connection and try again.</Alert>}
          </Box>
        )}
      </>
    );
  }

  const canSow = strip.status === "failed" || (strip.status === "ready" && strip.hasSeed > 0 && strip.data.groups.length > 0);
  const chipHeight = isMobile ? 44 : 40;
  return (
    <Box sx={{ display: "grid", gap: 2, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
        <Typography component="h2" variant="h5" ref={headingRef} tabIndex={-1} sx={{ fontWeight: 700, outline: "none" }}>Inventory</Typography>
        <Tooltip title={canSow ? "" : "No seed is ready to sow."}>
          <Box component="span">
            <Button variant="outlined" startIcon={<GrassOutlinedIcon />} disabled={!canSow} aria-describedby={canSow ? undefined : "sow-hint"} onClick={(e) => open("sow", "pick")(null, e.currentTarget)} sx={{ minHeight: 44 }}>Sow seed</Button>
          </Box>
        </Tooltip>
        {!canSow && <Box id="sow-hint" sx={srOnlySx}>No seed is ready to sow.</Box>}
      </Box>

      {!projectEmpty && <SeedStrip strip={strip} onFilter={(status) => setParams({ status })} />}
      {strip.status === "ready" && strip.countLater + strip.notHarvested > 0 && <HarvestBanner count={strip.countLater + strip.notHarvested} to={harvestDayPath} />}
      {result && <SowResultCard sowing={result} projectId={projectId} onDismiss={() => setResult(null)} onUndo={() => setSheet({ type: "undo", sowing: result })} />}

      {!projectEmpty && (
        <>
          <Box sx={{ display: "flex", gap: 1.5, flexDirection: { xs: "column", sm: "row" }, alignItems: { sm: "flex-start" } }}>
            <TextField
              id="inventory-search"
              type="text"
              label="Search by plant tag"
              size="small"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              inputProps={{ maxLength: 100 }}
              InputProps={{
                endAdornment: qInput ? (
                  <InputAdornment position="end">
                    <IconButton aria-label="Clear search" edge="end" onClick={() => setQInput("")} sx={{ width: 44, height: 44 }}><ClearIcon /></IconButton>
                  </InputAdornment>
                ) : null,
                sx: { height: 44 },
              }}
              sx={{ width: { xs: "100%", sm: 320 } }}
            />
            <TextField select size="small" label="Sort by" value={params.sort} onChange={(e) => setParams({ sort: e.target.value })} SelectProps={{ native: true }} sx={{ minWidth: 180, width: { xs: "100%", sm: "auto" }, "& .MuiInputBase-root": { height: 44 } }}>
              {SORT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>{o.label}</option>
              ))}
            </TextField>
          </Box>
          <Box role="group" aria-label="Filter by status" sx={{ display: "flex", gap: 1, flexWrap: { xs: "nowrap", sm: "wrap" }, overflowX: { xs: "auto", sm: "visible" }, pb: { xs: 0.5, sm: 0 } }}>
            {STATUS_CHIPS.map((c) => (
              <Chip
                key={c.id}
                clickable
                label={`${c.label}${count(c.id)}`}
                aria-pressed={params.status === c.id}
                color={params.status === c.id ? "primary" : "default"}
                variant={params.status === c.id ? "filled" : "outlined"}
                onClick={() => setParams({ status: c.id })}
                sx={{ height: chipHeight, minWidth: 44, borderRadius: chipHeight / 2, flex: "none" }}
              />
            ))}
          </Box>
          {params.plantId && (
            <Box>
              <Chip icon={<FilterAltOutlinedIcon />} color="primary" label={plantTag} aria-label={`${plantTag} (remove)`} onClick={() => setParams({ plantId: "" })} onDelete={() => setParams({ plantId: "" })} deleteIcon={<ClearIcon />} variant="outlined" sx={{ height: chipHeight, borderRadius: chipHeight / 2 }} />
            </Box>
          )}
        </>
      )}

      {list.refreshing && <LinearProgress aria-label="Loading" />}
      {list.status === "ready" && items.length > 0 && (
        <Typography variant="body2" color="text.secondary">{`Showing ${from} to ${to} of ${total.toLocaleString()}`}</Typography>
      )}
      {body}

      {sheet?.type === "lot" && (
        <LotSheet key={`${sheet.mode}-${sheet.row.pollinationId}-${sheet.row.lotId}`} mode={sheet.mode} row={sheet.row} userId={userId} projectId={projectId} focusCount={sheet.focusCount} onClose={() => setSheet(null)} onSaved={finish} onGone={() => finish("The list was refreshed.")} />
      )}
      {sheet?.type === "pollination" && (
        <PollinationSheet row={sheet.row} userId={userId} projectId={projectId} onClose={() => setSheet(null)} onSaved={finish} onGone={() => finish("The list was refreshed.")} />
      )}
      {sheet?.type === "delete" && (
        <DeleteDialog row={sheet.row} userId={userId} projectId={projectId} onClose={() => setSheet(null)} onDeleted={finish} onRefresh={() => finish("The list was refreshed.")} />
      )}

      {sheet?.type === "sow" && (
        <SowSheet
          key={`sow-${sheet.mode}-${sheet.row?.lotId ?? "list"}`}
          mode={sheet.mode}
          row={sheet.row}
          userId={userId}
          projectId={projectId}
          harvestDayPath={harvestDayPath}
          linesPath={linesPath}
          hasUncounted={strip.status === "ready" && strip.countLater + strip.notHarvested > 0}
          onClose={() => setSheet(null)}
          onSowed={sowed}
        />
      )}
      {sheet?.type === "history" && (
        <SowingHistorySheet
          row={sheet.row}
          userId={userId}
          projectId={projectId}
          onClose={() => {
            setSheet(null);
            refreshAll();
          }}
          onUndone={(sowing, r) => {
            refreshAll();
            showToast(r?.gone || !sowing ? "Nothing to undo. It was already removed." : undoneToast(sowing));
          }}
        />
      )}
      {sheet?.type === "undo" && (
        <UndoSowingDialog
          userId={userId}
          projectId={projectId}
          sowingId={sheet.sowing.id}
          onClose={() => setSheet(null)}
          onUndone={(sowing, r) => {
            setSheet(null);
            setResult(null);
            refreshAll();
            showToast(r?.gone || !sowing ? "Nothing to undo. It was already removed." : undoneToast(sowing));
          }}
        />
      )}

      <Box role="status" sx={srOnlySx}>{polite}</Box>
      <Toast toast={toast} onClose={closeToast} lift={sheet && isMobile ? 76 : 0} />
    </Box>
  );
}
