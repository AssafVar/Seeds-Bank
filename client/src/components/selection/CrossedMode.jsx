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
import SwapHorizOutlinedIcon from "@mui/icons-material/SwapHorizOutlined";
import usePagedList from "../../hooks/usePagedList";
import { DEFAULT_ROWS, PHONE_PAGE_SIZE } from "../../libs/selection";
import { crossesLabel, describeKeptLoadError, describeSeedError, shortDate, tagOrder } from "../../libs/seeds";
import { getFatherCandidates, getKeptPlants, undoSelfBatch } from "../../services/serverCalls";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";
import CrossBulkBar from "./CrossBulkBar.jsx";
import CrossPlantCard from "./CrossPlantCard.jsx";
import CrossedTable from "./CrossedTable.jsx";
import FatherCard from "./FatherCard.jsx";
import FatherPickerSheet from "./FatherPickerSheet.jsx";
import MarkCrossedSheet from "./MarkCrossedSheet.jsx";

const snapshot = (i) => ({ plantId: i.plantId, tag: i.tag });
const NONE = new Set();

function EmptyState({ title, text, onBack }) {
  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 3, display: "grid", gap: 1, justifyItems: "start" }}>
      <SwapHorizOutlinedIcon color="primary" sx={{ fontSize: 36 }} aria-hidden="true" />
      <Typography component="h2" variant="h5" sx={{ fontWeight: 700 }}>{title}</Typography>
      <Typography color="text.secondary">{text}</Typography>
      <Button variant="contained" onClick={onBack} sx={{ minHeight: 44 }}>Back to Select</Button>
    </Paper>
  );
}

// The Mark crossed body of the Select page: choose the father, tick the mothers,
// confirm, and Undo through the toast. The father stays chosen after a save.
export default function CrossedMode({ userId, projectId, populationId, label, isMobile, populations, onBack, showToast, setPolite }) {
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_ROWS);
  const [page, setPage] = useState(1);
  const [ticked, setTicked] = useState(() => new Map());
  const [father, setFather] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [repeatIds, setRepeatIds] = useState(NONE);
  const [success, setSuccess] = useState(null);
  const [solo, setSolo] = useState("ok");
  const navigate = useNavigate();
  const headingRef = useRef(null);
  // After a save the sheet's opener is gone, so focus goes to the heading once the sheet has exited.
  const focusAfterExit = useRef(false);
  const onSheetExited = () => {
    if (!focusAfterExit.current) return;
    focusAfterExit.current = false;
    headingRef.current?.focus();
  };
  const fatherButtonRef = useRef(null);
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

  // A new population starts clean: the father goes too.
  useEffect(() => {
    setTicked(new Map());
    setFather(null);
    setRepeatIds(NONE);
    setSuccess(null);
    setPage(1);
  }, [populationId]);

  // With one kept plant here, the father picker may have nobody else to offer.
  const onlyPlantId = kept.status === "ready" && total === 1 && items.length === 1 ? items[0].plantId : null;
  useEffect(() => {
    if (!onlyPlantId) {
      setSolo("ok");
      return undefined;
    }
    let current = true;
    setSolo("checking");
    getFatherCandidates(userId, projectId, { page: 1, pageSize: 2 })
      .then((res) => current && setSolo((res.items ?? []).every((c) => c.plantId === onlyPlantId) ? "only" : "ok"))
      .catch(() => current && setSolo("ok"));
    return () => {
      current = false;
    };
  }, [onlyPlantId, userId, projectId]);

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
  const mothersHere = items.filter((i) => i.plantId !== father?.plantId);
  const tickAll = () => toggleMany(mothersHere, true);
  const clear = () => {
    setTicked(new Map());
    setRepeatIds(NONE);
  };

  const mothers = useMemo(() => [...ticked.values()].sort(tagOrder), [ticked]);
  const tickedIds = useMemo(() => new Set(ticked.keys()), [ticked]);
  const from = isMobile ? (items.length ? 1 : 0) : (page - 1) * pageSize + (items.length ? 1 : 0);
  const to = isMobile ? items.length : (page - 1) * pageSize + items.length;
  const remaining = Math.max(0, total - items.length);
  const projectPath = `/app/projects/${encodeURIComponent(projectId)}`;

  const choose = (candidate) => {
    setFather({
      plantId: candidate.plantId,
      tag: candidate.tag,
      populationId: candidate.populationId,
      populationName: candidate.populationName,
      lineName: candidate.lineName,
      label: candidate.label,
      crossedAsFatherCount: candidate.crossedAsFatherCount ?? 0,
    });
    setPickerOpen(false);
    setPolite(`Father chosen: ${candidate.tag}.`);
    setTimeout(() => fatherButtonRef.current?.focus(), 0);
  };

  // ---- save and undo ----
  const undo = async (batchId, done) => {
    const undone = done.count;
    try {
      await undoSelfBatch(userId, projectId, batchId);
      showToast(`Undone. ${undone === 1 ? "1 pollination was" : `${undone} pollinations were`} removed.`, "success");
      if (mounted.current) {
        setSuccess(null);
        setFather((f) => (f && f.plantId === done.fatherId ? { ...f, crossedAsFatherCount: Math.max(0, f.crossedAsFatherCount - done.mothers.length) } : f));
        setTicked(new Map(done.mothers.map((p) => [p.plantId, p])));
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
        showToast("Seed was already recorded for some of these, so this cannot be undone. Remove them one by one in Inventory.", "error", {
          label: "Open Inventory",
          onClick: () => navigate(`${projectPath}/inventory?status=notHarvested`),
        });
      } else {
        showToast("Could not undo. Nothing was changed. Try again from Inventory.", "error");
      }
    }
  };

  const onDone = ({ result, date, mothers: done, father: usedFather, count }) => {
    const n = result.pollinations?.length || count;
    setSheetOpen(false);
    setTicked(new Map());
    setRepeatIds(NONE);
    setSuccess({ count: n, fatherTag: usedFather.tag });
    setFather((f) => (f && f.plantId === usedFather.plantId ? { ...f, crossedAsFatherCount: f.crossedAsFatherCount + done.length } : f));
    reload();
    setPolite(`Recorded ${crossesLabel(n)}.`);
    showToast(`Recorded ${crossesLabel(n)} on ${shortDate(date)}.`, "success", { label: "Undo", onClick: () => undo(result.batchId, { mothers: done, count: n, fatherId: usedFather.plantId }) });
    focusAfterExit.current = true;
  };

  const leaveOut = (ids) => {
    const next = new Map(ticked);
    ids.forEach((id) => next.delete(id));
    setTicked(next);
    reload();
    if (next.size === 0) setSheetOpen(false);
  };

  const fatherGone = () => {
    setFather(null);
    setSheetOpen(false);
    setPickerOpen(true);
  };

  // ---- body ----
  let body;
  if (kept.status === "loading" || solo === "checking") {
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
    body = <EmptyState title="No kept plants yet" text="Crosses start from plants you decided Keep. Review the ranking and mark your best plants Keep first." onBack={onBack} />;
  } else if (solo === "only") {
    body = <EmptyState title="Only one kept plant" text="A cross needs a mother and a different father. Mark more plants Keep on the Select page, then come back." onBack={onBack} />;
  } else {
    body = (
      <>
        {kept.refreshing && <LinearProgress aria-label="Loading" />}
        {isMobile ? (
          <Box component="ul" aria-busy={kept.refreshing} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, pb: ticked.size > 0 ? `${BOTTOM_NAV_HEIGHT + 96}px` : 0 }}>
            {items.map((item) => (
              <CrossPlantCard key={item.plantId} item={item} projectId={projectId} ticked={ticked.has(item.plantId)} isFather={item.plantId === father?.plantId} repeat={repeatIds.has(item.plantId)} onToggle={toggle} />
            ))}
          </Box>
        ) : (
          <CrossedTable
            items={items}
            projectId={projectId}
            ticked={ticked}
            fatherPlantId={father?.plantId}
            repeatIds={repeatIds}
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
        {ticked.size > 0 && <CrossBulkBar count={ticked.size} fatherTag={father?.tag} isMobile={isMobile} onClear={clear} onRecord={() => setSheetOpen(true)} />}
      </>
    );
  }
  const listed = kept.status === "ready" && total > 0 && solo !== "only" && solo !== "checking";

  return (
    <Box sx={{ display: "grid", gap: 2, minWidth: 0 }}>
      <Box sx={{ display: "grid", gap: 1 }}>
        <Box>
          <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ minHeight: 44, ml: -1 }}>Back to Select</Button>
        </Box>
        <Typography component="h1" variant="h1" ref={headingRef} tabIndex={-1} sx={{ outline: "none" }}>Mark crossed</Typography>
        {label && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{label}</Typography>}
        <Typography variant="body2">Only plants you decided Keep are listed as mothers. The father can be any Keep plant in this project.</Typography>
      </Box>

      {success && (
        <Alert severity="success" onClose={() => setSuccess(null)}>
          {`${crossesLabel(success.count)} recorded with father `}
          <Box component="span" sx={{ whiteSpace: "nowrap" }}>{success.fatherTag}</Box>
          {". Add the seed count in Inventory after harvest. "}
          <Button size="small" color="inherit" component={RouterLink} to={`${projectPath}/inventory?status=notHarvested`} sx={{ minHeight: 44, fontWeight: 700 }}>Open Inventory</Button>
        </Alert>
      )}

      {listed && (
        <>
          <FatherCard father={father} onChoose={() => setPickerOpen(true)} buttonRef={fatherButtonRef} />
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
            <Box>
              <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700 }}>Tick the mothers</Typography>
              <Typography variant="body2" color="text.secondary">{`Showing ${from} to ${to} of ${total}`}</Typography>
            </Box>
            <Box sx={{ display: "flex", gap: 1 }}>
              <Button disabled={!father || mothersHere.length === 0} onClick={tickAll} sx={{ minHeight: 44 }}>{`Tick all (${mothersHere.length})`}</Button>
              {ticked.size > 0 && <Button onClick={clear} sx={{ minHeight: 44 }}>Clear</Button>}
            </Box>
          </Box>
        </>
      )}
      {body}

      <FatherPickerSheet
        open={pickerOpen}
        userId={userId}
        projectId={projectId}
        father={father}
        tickedIds={tickedIds}
        populations={populations}
        onClose={() => setPickerOpen(false)}
        onChoose={choose}
      />
      <MarkCrossedSheet
        open={sheetOpen && mothers.length > 0 && Boolean(father)}
        father={father}
        mothers={mothers}
        userId={userId}
        projectId={projectId}
        populationId={populationId}
        onClose={() => setSheetOpen(false)}
        onExited={onSheetExited}
        onDone={onDone}
        onLeaveOut={leaveOut}
        onRefresh={leaveOut}
        onUntick={leaveOut}
        onFatherGone={fatherGone}
        onRepeat={(ids) => setRepeatIds(new Set(ids))}
      />
    </Box>
  );
}
