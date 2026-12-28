import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import SpaOutlinedIcon from "@mui/icons-material/SpaOutlined";
import usePagedList from "../../hooks/usePagedList";
import { DEFAULT_ROWS, PHONE_PAGE_SIZE } from "../../libs/selection";
import { describeKeptLoadError, describeSeedError, notSelfedIds, plantsLabel, shortDate, tagOrder } from "../../libs/seeds";
import { getKeptPlants, undoSelfBatch } from "../../services/serverCalls";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";
import MarkSelfedSheet from "./MarkSelfedSheet.jsx";
import SelfBulkBar from "./SelfBulkBar.jsx";
import SelfPlantCard from "./SelfPlantCard.jsx";
import SelfedTable from "./SelfedTable.jsx";

const snapshot = (i) => ({ plantId: i.plantId, tag: i.tag, selfedCount: i.selfedCount ?? 0 });

// The Mark selfed body of the Select page: Keep plants with ticks, a bulk bar,
// the confirm sheet, and Undo through the toast.
export default function SelfedMode({ userId, projectId, populationId, label, isMobile, onBack, onReviewMaybe, showToast, setPolite }) {
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_ROWS);
  const [page, setPage] = useState(1);
  const [ticked, setTicked] = useState(() => new Map());
  const [sheetOpen, setSheetOpen] = useState(false);
  const [success, setSuccess] = useState(null);
  const navigate = useNavigate();
  const headingRef = useRef(null);
  // After a save the sheet's opener is gone, so focus goes to the heading once the sheet has exited.
  const focusAfterExit = useRef(false);
  const onSheetExited = () => {
    if (!focusAfterExit.current) return;
    focusAfterExit.current = false;
    headingRef.current?.focus();
  };
  const mounted = useRef(true);
  const prevItems = useRef([]);
  const reloading = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchPage = useCallback(
    async (p, size) => {
      const res = await getKeptPlants(userId, projectId, populationId, { page: p, pageSize: size });
      return { items: res.items ?? [], total: res.totalCount ?? 0 };
    },
    [userId, projectId, populationId]
  );
  const pageSize = isMobile ? PHONE_PAGE_SIZE : rowsPerPage;
  const kept = usePagedList({ fetchPage, identity: `${userId}|${projectId}|${populationId}`, paramsKey: "kept", append: isMobile, page, pageSize });
  const { items, total } = kept;

  // A new population starts clean.
  useEffect(() => {
    setTicked(new Map());
    setSuccess(null);
    setPage(1);
  }, [populationId]);

  // After a refetch, a ticked plant that was listed and is gone is no longer kept.
  useEffect(() => {
    if (kept.status !== "ready" || kept.refreshing) return;
    if (reloading.current && items !== prevItems.current) {
      reloading.current = false;
      const now = new Set(items.map((i) => i.plantId));
      const before = new Set(prevItems.current.map((i) => i.plantId));
      const gone = [...ticked.keys()].filter((id) => before.has(id) && !now.has(id));
      if (gone.length > 0) {
        setTicked((m) => {
          const next = new Map(m);
          gone.forEach((id) => next.delete(id));
          return next;
        });
        setPolite(`${gone.length === 1 ? "1 ticked plant is" : `${gone.length} ticked plants are`} no longer kept and ${gone.length === 1 ? "was" : "were"} unticked.`);
      }
    }
    if (!reloading.current) prevItems.current = items;
  }, [kept.status, kept.refreshing, items, ticked, setPolite]);

  const reload = () => {
    reloading.current = true;
    prevItems.current = items;
    kept.reload();
  };

  const toggle = (item) =>
    setTicked((m) => {
      const next = new Map(m);
      if (next.has(item.plantId)) next.delete(item.plantId);
      else next.set(item.plantId, snapshot(item));
      return next;
    });
  const toggleMany = (rows, on) =>
    setTicked((m) => {
      const next = new Map(m);
      rows.forEach((r) => (on ? next.set(r.plantId, snapshot(r)) : next.delete(r.plantId)));
      return next;
    });
  const tickAll = () => toggleMany(items.filter((i) => !(i.selfedCount > 0)), true);
  const clear = () => setTicked(new Map());

  const plants = useMemo(() => [...ticked.values()].sort(tagOrder), [ticked]);
  const freeCount = notSelfedIds(items).length;
  const allSelfed = kept.status === "ready" && total > 0 && items.length === total && freeCount === 0;
  const from = isMobile ? (items.length ? 1 : 0) : (page - 1) * pageSize + (items.length ? 1 : 0);
  const to = isMobile ? items.length : (page - 1) * pageSize + items.length;
  const remaining = Math.max(0, total - items.length);
  const projectPath = `/app/projects/${encodeURIComponent(projectId)}`;

  // ---- save and undo ----
  const undo = async (batchId, done) => {
    const undone = done.length;
    try {
      await undoSelfBatch(userId, projectId, batchId);
      showToast(`Undone. ${undone === 1 ? "1 pollination was" : `${undone} pollinations were`} removed.`, "success");
      if (mounted.current) {
        setSuccess(null);
        setTicked(new Map(done.map((p) => [p.plantId, p])));
        reload();
      }
    } catch (err) {
      const e = describeSeedError(err);
      if (e.status === 404) {
        showToast("Nothing to undo. It was already removed.", "success");
        if (mounted.current) {
          setSuccess(null);
          reload();
        }
      } else if (e.code === "has_lots") {
        showToast("Seed was already recorded for some of these plants, so this cannot be undone. Remove them one by one in Inventory.", "error", {
          label: "Open Inventory",
          onClick: () => navigate(`${projectPath}/inventory?status=notHarvested`),
        });
      } else {
        showToast("Could not undo. Nothing was changed. Try again from Inventory.", "error");
      }
    }
  };

  const onDone = ({ result, date, plants: done }) => {
    const n = result.pollinations?.length || done.length;
    setSheetOpen(false);
    setTicked(new Map());
    setSuccess({ count: n });
    reload();
    setPolite(`Marked ${plantsLabel(n)} selfed.`);
    showToast(`Marked ${plantsLabel(n)} selfed on ${shortDate(date)}.`, "success", { label: "Undo", onClick: () => undo(result.batchId, done) });
    focusAfterExit.current = true;
  };

  const leaveOut = (ids) => {
    const next = new Map(ticked);
    ids.forEach((id) => next.delete(id));
    setTicked(next);
    reload();
    if (next.size === 0) setSheetOpen(false);
  };

  // ---- body ----
  let body;
  if (kept.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading kept plants" sx={{ display: "grid", gap: 1.5 }}>
        {Array.from({ length: isMobile ? 3 : 5 }).map((_, i) => (
          <Skeleton key={i} variant="rounded" height={isMobile ? 96 : 52} />
        ))}
      </Box>
    );
  } else if (kept.status === "error") {
    const e = describeKeptLoadError(kept.error);
    body = (
      <Alert severity={e.kind === "rate" ? "warning" : "error"} action={e.kind === "forbidden" ? null : <Button color="inherit" onClick={kept.retry} sx={{ minHeight: 44 }}>Try again</Button>}>
        {e.message}
      </Alert>
    );
  } else if (total === 0) {
    body = (
      <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3, display: "grid", gap: 1, justifyItems: "start" }}>
        <SpaOutlinedIcon color="primary" sx={{ fontSize: 36 }} aria-hidden="true" />
        <Typography component="h2" variant="h5" sx={{ fontWeight: 700 }}>No kept plants</Typography>
        <Typography color="text.secondary">Plants you decide Keep on the Select page show up here.</Typography>
        <Button variant="contained" onClick={onBack} sx={{ minHeight: 44 }}>Back to Select</Button>
      </Paper>
    );
  } else {
    body = (
      <>
        {kept.refreshing && <LinearProgress aria-label="Loading" />}
        {isMobile ? (
          <Box component="ul" aria-busy={kept.refreshing} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, pb: ticked.size > 0 ? `${BOTTOM_NAV_HEIGHT + 96}px` : 0 }}>
            {items.map((item) => (
              <SelfPlantCard key={item.plantId} item={item} projectId={projectId} ticked={ticked.has(item.plantId)} onToggle={toggle} />
            ))}
          </Box>
        ) : (
          <SelfedTable
            items={items}
            projectId={projectId}
            ticked={ticked}
            onToggle={toggle}
            onToggleMany={toggleMany}
            page={page}
            rowsPerPage={rowsPerPage}
            total={total}
            onPage={(p) => setPage(p)}
            onRowsPerPage={(n) => {
              setRowsPerPage(n);
              setPage(1);
            }}
            busy={kept.refreshing}
          />
        )}
        {isMobile && remaining > 0 && (
          <Box sx={{ display: "grid", gap: 1, justifyItems: "center" }}>
            <Button variant="outlined" fullWidth disabled={kept.loadingMore} onClick={kept.loadMore} sx={{ minHeight: 48 }}>
              {`Show ${Math.min(PHONE_PAGE_SIZE, remaining)} more (${remaining} left)`}
            </Button>
            {kept.moreError && <Alert severity="error" sx={{ width: "100%" }}>Could not load more plants. Check your connection and try again.</Alert>}
          </Box>
        )}
        {ticked.size > 0 && <SelfBulkBar count={ticked.size} isMobile={isMobile} onClear={clear} onMark={() => setSheetOpen(true)} />}
      </>
    );
  }

  return (
    <Box sx={{ display: "grid", gap: 2, minWidth: 0 }}>
      <Box sx={{ display: "grid", gap: 1 }}>
        <Box>
          <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ minHeight: 44, ml: -1 }}>Back to Select</Button>
        </Box>
        <Typography component="h1" variant="h1" ref={headingRef} tabIndex={-1} sx={{ outline: "none" }}>Mark selfed</Typography>
        {label && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{label}</Typography>}
        <Typography variant="body2">
          Only plants you decided Keep are listed. Maybe plants are not.{" "}
          <Button size="small" onClick={onReviewMaybe} sx={{ minHeight: 44, verticalAlign: "baseline", textTransform: "none" }}>Review Maybe plants</Button>
        </Typography>
      </Box>

      {success && (
        <Alert severity="success" onClose={() => setSuccess(null)}>
          {`${plantsLabel(success.count)} marked selfed. Add the seed count in Inventory after harvest. `}
          <Button size="small" color="inherit" component={RouterLink} to={`${projectPath}/inventory?status=notHarvested`} sx={{ minHeight: 44, fontWeight: 700 }}>Open Inventory</Button>
        </Alert>
      )}

      {kept.status === "ready" && total > 0 && (
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
          <Typography variant="body2" color="text.secondary">
            {allSelfed ? `All ${total} kept plants are already selfed. You can still tick one to record another pollination.` : `Showing ${from} to ${to} of ${total}`}
          </Typography>
          <Box sx={{ display: "flex", gap: 1 }}>
            {freeCount > 0 && <Button onClick={tickAll} sx={{ minHeight: 44 }}>{`Tick all not yet selfed (${freeCount})`}</Button>}
            {ticked.size > 0 && <Button onClick={clear} sx={{ minHeight: 44 }}>Clear</Button>}
          </Box>
        </Box>
      )}
      {body}

      <MarkSelfedSheet
        open={sheetOpen && plants.length > 0}
        plants={plants}
        userId={userId}
        projectId={projectId}
        populationId={populationId}
        onClose={() => setSheetOpen(false)}
        onExited={onSheetExited}
        onDone={onDone}
        onLeaveOut={leaveOut}
        onRefresh={leaveOut}
      />
    </Box>
  );
}
