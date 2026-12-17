import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import CircularProgress from "@mui/material/CircularProgress";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import Skeleton from "@mui/material/Skeleton";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import BulkBar from "../../components/selection/BulkBar.jsx";
import DecisionTiles from "../../components/selection/DecisionTiles.jsx";
import { NoCutPanel, NoMatchPanel, ReasonPanel } from "../../components/selection/EmptyStates.jsx";
import PlantCard from "../../components/selection/PlantCard.jsx";
import PlantsTable from "../../components/selection/PlantsTable.jsx";
import RankingNotice from "../../components/selection/RankingNotice.jsx";
import ScoreInfoButton from "../../components/selection/ScoreInfoButton.jsx";
import CrossedMode from "../../components/selection/CrossedMode.jsx";
import SelfedMode from "../../components/selection/SelfedMode.jsx";
import SelectHeader from "../../components/selection/SelectHeader.jsx";
import ShortcutsButton from "../../components/selection/ShortcutsButton.jsx";
import SuggestDialog from "../../components/selection/SuggestDialog.jsx";
import Toast, { useToast } from "../../components/common/Toast.jsx";
import { usePhotoEvents } from "../../components/photos/photosContext";
import { summarizePhotos } from "../../libs/photos";
import NotFoundPage from "../notFound/NotFoundPage.jsx";
import useAuth from "../../hooks/useAuth";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import useProjectOverview from "../../hooks/useProjectOverview";
import useProjectTraits from "../../hooks/useProjectTraits";
import useRanking from "../../hooks/useRanking";
import { cuttingCount } from "../../libs/targets";
import { bulkDecisions, deleteDecision, getPopulationRanking, putDecision } from "../../services/serverCalls";
import {
  DEFAULT_ROWS, PHONE_PAGE_SIZE, applyDecisionLocally, bulkUndoItems, decisionLabel, describeBulkError, describeSaveError,
  emptyReason, isIdParam, isManualMode, matchesFilter, parseView, populationLabel, viewSearch,
} from "../../libs/selection";
import { srOnlySx } from "../../styles/selectionStyle";
import NeedsSignalButton from "../../components/offline/NeedsSignalButton.jsx";

const UNDO_MS = 10000;
const plantsWord = (n) => `${n} ${n === 1 ? "plant" : "plants"}`;
const FILTER_WORDS = { any: "all plants", keep: "Keep", maybe: "Maybe", discard: "Discard", undecided: "Undecided", review: "To review" };

// /app/projects/:projectId/populations/:populationId/select. Rank a population
// against the project's targets, then keep, maybe or discard each plant.
export default function SelectPlantsPage() {
  const { populationId } = useParams();
  if (!isIdParam(populationId)) return <NotFoundPage inApp />;
  return <SelectPlants populationId={Number(populationId)} />;
}

function SelectPlants({ populationId }) {
  const { projectId } = useParams();
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const location = useLocation();
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const [searchParams, setSearchParams] = useSearchParams();
  const view = useMemo(() => parseView(searchParams), [searchParams]);
  const [rowsPerPage, setRowsPerPage] = useState(DEFAULT_ROWS);
  const pageSize = isMobile ? PHONE_PAGE_SIZE : rowsPerPage;
  useDocumentTitle({ selfed: "Mark selfed", crossed: "Mark crossed" }[searchParams.get("mode")] ?? "Select plants");

  const overview = useProjectOverview({ userId, projectId });
  const projectTraits = useProjectTraits({ userId, projectId });
  const data = useRanking({ userId, projectId, populationId, list: view.list, decision: view.show, sort: view.sort, pageSize });
  const { ranking, items } = data;
  const { toast, showToast, closeToast } = useToast();
  // A photo saved or removed anywhere: the cover and count on the card or row follow.
  const { patchItem } = data;
  usePhotoEvents((e) => {
    if (e.projectId !== projectId) return;
    if (e.kind === "added") patchItem(e.plantId, (i) => ({ ...i, photoCount: (i.photoCount ?? 0) + 1, coverPhotoId: i.coverPhotoId ?? e.photo.photoId }));
    else patchItem(e.plantId, (i) => ({ ...i, ...summarizePhotos(e.photos) }));
  });

  const [rowStates, setRowStates] = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const [bulk, setBulk] = useState({ busy: false, error: "", retry: null });
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [polite, setPolite] = useState("");
  const [assertive, setAssertive] = useState("");
  const [refreshLocked, setRefreshLocked] = useState(false);
  const [markAll, setMarkAll] = useState({ status: "idle", items: [] });
  const selfedRef = useRef(null);
  const focusSelfed = useRef(false);
  const crossedRef = useRef(null);
  const focusCrossed = useRef(false);
  const timers = useRef(new Map());
  const headingRef = useRef(null);
  const summaryRef = useRef(null);
  const suggestRef = useRef(null);
  const listRef = useRef(null);
  const viewChanged = useRef(false);
  const sawRefresh = useRef(false);
  const lengthBefore = useRef(null);

  const line = overview.lines.find((l) => (l.populations ?? []).some((p) => p.id === populationId));
  const population = line?.populations.find((p) => p.id === populationId);
  const units = useMemo(() => Object.fromEntries(projectTraits.traits.filter((t) => t.unit).map((t) => [t.id, t.unit])), [projectTraits.traits]);
  const linesPath = `/app/projects/${encodeURIComponent(projectId)}/lines`;
  const backTo = location.state?.from ?? linesPath;
  const here = `${location.pathname}${location.search}`;
  const linkState = { from: here };
  const targetsTo = `/app/projects/${encodeURIComponent(projectId)}/traits?view=targets`;
  const scoreTo = `/app/projects/${encodeURIComponent(projectId)}/score`;

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => clearTimeout(t));
  }, []);

  // Mark selfed is a mode of this page: ?mode=selfed, kept through reloads and Back.
  const selfedMode = searchParams.get("mode") === "selfed";
  const openSelfed = () => {
    const p = new URLSearchParams(viewSearch(view));
    p.set("mode", "selfed");
    setSelected(new Set());
    setSearchParams(p, { replace: true, state: location.state });
  };
  const closeSelfed = (patch = {}) => {
    setSearchParams(viewSearch({ ...view, ...patch }), { replace: true, state: location.state });
  };
  useEffect(() => {
    if (!selfedMode && focusSelfed.current && selfedRef.current) {
      focusSelfed.current = false;
      selfedRef.current.focus();
    }
  }, [selfedMode, ranking]);

  // Mark crossed is the other mode: ?mode=crossed. The two never overlap.
  const crossedMode = searchParams.get("mode") === "crossed";
  const openCrossed = () => {
    const p = new URLSearchParams(viewSearch(view));
    p.set("mode", "crossed");
    setSelected(new Set());
    setSearchParams(p, { replace: true, state: location.state });
  };
  useEffect(() => {
    if (!crossedMode && focusCrossed.current && crossedRef.current) {
      focusCrossed.current = false;
      crossedRef.current.focus();
    }
  }, [crossedMode, ranking]);

  const setView = (patch) => {
    viewChanged.current = true;
    setSearchParams(viewSearch({ ...view, ...patch }), { replace: true, state: location.state });
  };

  // A filter, tab, sort or page-size change starts a fresh list: ticks go, focus
  // moves to the list heading and the result is announced.
  useEffect(() => {
    setSelected(new Set());
    setBulk({ busy: false, error: "", retry: null });
  }, [view.list, view.show, view.sort, pageSize, data.page]);
  useEffect(() => {
    if (!viewChanged.current) return;
    if (data.refreshing) {
      sawRefresh.current = true;
      return;
    }
    if (!sawRefresh.current || data.status !== "ready") return;
    viewChanged.current = false;
    sawRefresh.current = false;
    setPolite(`Showing ${plantsWord(data.total)}, ${FILTER_WORDS[view.show]}.`);
    headingRef.current?.focus();
  }, [data.refreshing, data.status, data.total, view.show]);

  // After "Show more" the first new card takes focus.
  useEffect(() => {
    if (!data.loadingMore && lengthBefore.current !== null && items.length > lengthBefore.current) {
      const first = items[lengthBefore.current];
      document.getElementById(`plant-${first.plantId}`)?.focus();
      setPolite(`${plantsWord(items.length - lengthBefore.current)} loaded.`);
      lengthBefore.current = null;
    }
  }, [data.loadingMore, items]);

  const setRow = useCallback((plantId, state) => {
    clearTimeout(timers.current.get(plantId));
    setRowStates((prev) => {
      const next = { ...prev };
      if (state) next[plantId] = state;
      else delete next[plantId];
      return next;
    });
    if (state?.status === "saved") {
      timers.current.set(plantId, setTimeout(() => setRow(plantId, null), 2000));
    }
  }, []);

  // ---- one plant ----
  const perform = async (item, action) => {
    const prev = item.decision;
    const target = action.type === "review" ? prev?.decision : action.decision;
    setRow(item.plantId, { status: "saving", action: action.type, decision: target });
    try {
      let next = null;
      if (action.type === "clear") {
        await deleteDecision(userId, projectId, populationId, item.plantId);
      } else {
        // A PUT replaces the note, so the current note always goes with it.
        const note = action.type === "note" ? action.note || null : prev?.note ?? null;
        const res = await putDecision(userId, projectId, populationId, item.plantId, { decision: target, note });
        next = { decision: res.decision, note: res.note ?? null, decidedAt: res.decidedAt, rankingChanged: false };
      }
      data.patchItem(item.plantId, (i) => ({ ...i, decision: next }));
      data.patchCounts((c) => applyDecisionLocally(c, prev?.decision ?? null, next?.decision ?? null, Boolean(prev?.rankingChanged)));
      if (action.type === "clear") {
        setRow(item.plantId, null);
        setPolite(`${item.tag}: decision cleared.`);
        showToast(prev?.note ? `Decision and note cleared for ${item.tag}.` : `Decision cleared for ${item.tag}.`, "success", {
          label: "Undo",
          onClick: () => undoClear(item, prev),
        });
      } else {
        setRow(item.plantId, { status: "saved" });
        setPolite(
          action.type === "review" ? `${item.tag}: marked as reviewed.` : action.type === "note" ? "Note saved." : `${item.tag} marked ${decisionLabel(target)}.`
        );
      }
      return true;
    } catch (err) {
      const info = describeSaveError(err, { decision: target, tag: item.tag, action: action.type });
      setRow(item.plantId, { status: "error", kind: info.kind, message: info.message, retry: () => perform(item, action) });
      if (info.kind !== "note") setAssertive(info.message);
      if (info.refresh) data.reload();
      return false;
    }
  };

  const undoClear = async (item, prev) => {
    try {
      const res = await putDecision(userId, projectId, populationId, item.plantId, { decision: prev.decision, note: prev.note ?? null });
      const restored = { decision: res.decision, note: res.note ?? null, decidedAt: res.decidedAt, rankingChanged: false };
      data.patchItem(item.plantId, (i) => ({ ...i, decision: restored }));
      data.patchCounts((c) => applyDecisionLocally(c, null, restored.decision, false));
      showToast("Undone.", "success");
    } catch (err) {
      showToast("Could not undo. Nothing was changed. Try again from the list.", "error");
    }
  };

  const onDecide = (item, decision) => perform(item, { type: "set", decision });
  const onClear = (item) => perform(item, { type: "clear" });
  const onSaveNote = (item, note) => perform(item, { type: "note", decision: item.decision?.decision, note });
  const onReview = (item) => perform(item, { type: "review" });
  const onRetry = (item) => rowStates[item.plantId]?.retry?.();
  const onDismiss = (item) => setRow(item.plantId, null);
  const handlers = { onDecide, onClear, onSaveNote, onReview, onRetry, onDismiss };

  // ---- several plants (desktop bulk bar) ----
  // changes: [{ plantId, before, after }] with before/after a decision object or null.
  const patchMany = (changes) => {
    changes.forEach((c) => {
      data.patchItem(c.plantId, (i) => ({ ...i, decision: c.after }));
      data.patchCounts((counts) => applyDecisionLocally(counts, c.before?.decision ?? null, c.after?.decision ?? null, Boolean(c.before?.rankingChanged)));
    });
  };

  const runBulk = async (kind, decision) => {
    const chosen = items.filter((i) => selected.has(i.plantId));
    const targets = kind === "review" ? chosen.filter((i) => i.decision?.rankingChanged) : chosen;
    if (targets.length === 0) return;
    const send = targets.map((i) => ({ plantId: i.plantId, decision: kind === "review" ? i.decision.decision : decision }));
    setBulk({ busy: true, error: "", retry: null });
    try {
      await bulkDecisions(userId, projectId, populationId, { items: send });
      const now = new Date().toISOString();
      // A bulk call keeps each plant's note, so the new row keeps it too.
      const changes = targets.map((i) => ({
        plantId: i.plantId,
        prev: i.decision?.decision ?? null,
        before: i.decision ?? null,
        after: { decision: kind === "review" ? i.decision.decision : decision, note: i.decision?.note ?? null, decidedAt: now, rankingChanged: false },
      }));
      patchMany(changes);
      setSelected(new Set());
      setBulk({ busy: false, error: "", retry: null });
      setTimeout(() => listRef.current?.querySelector('tbody input[type="checkbox"]')?.focus(), 0);
      if (kind === "review") {
        showToast(`${plantsWord(targets.length)} marked as reviewed.`);
      } else {
        setPolite(`${plantsWord(targets.length)} marked ${decisionLabel(decision)}. Undo is available.`);
        showToast(`${plantsWord(targets.length)} marked ${decisionLabel(decision)}.`, "success", { label: "Undo", onClick: () => undoBulk(changes) }, UNDO_MS);
      }
    } catch (err) {
      setBulk({ busy: false, error: describeBulkError(err), retry: () => runBulk(kind, decision) });
    }
  };

  const undoBulk = async (changes) => {
    try {
      await bulkDecisions(userId, projectId, populationId, { items: bulkUndoItems(changes) });
      patchMany(changes.map((c) => ({ plantId: c.plantId, before: c.after, after: c.before ? { ...c.before, rankingChanged: false } : null })));
      showToast("Undone.", "success");
    } catch (err) {
      showToast("Could not undo. Nothing was changed. Try again from the list.", "error");
    }
  };

  // ---- Suggest ----
  const onSuggestApplied = ({ count, changes }) => {
    setSuggestOpen(false);
    data.reload();
    setPolite(`${plantsWord(count)} marked Keep. Undo is available.`);
    showToast(`${plantsWord(count)} marked Keep.`, "success", {
      label: "Undo",
      onClick: async () => {
        try {
          await bulkDecisions(userId, projectId, populationId, { items: bulkUndoItems(changes) });
          data.reload();
          showToast("Undone.", "success");
        } catch (err) {
          showToast("Could not undo. Nothing was changed. Try again from the list.", "error");
        }
      },
    }, UNDO_MS);
  };

  // ---- mark every flagged plant as reviewed ----
  const startMarkAll = async () => {
    setMarkAll({ status: "loading", items: [] });
    try {
      let all = [];
      for (let page = 1; page <= 20; page += 1) {
        const res = await getPopulationRanking(userId, projectId, populationId, { page, pageSize: 500, list: view.list, decision: "review", sort: "tag" });
        const got = res.items?.items ?? [];
        all = all.concat(got);
        if (got.length === 0 || all.length >= (res.items?.totalCount ?? 0)) break;
      }
      setMarkAll({ status: "confirm", items: all });
    } catch (err) {
      setMarkAll({ status: "idle", items: [] });
      showToast("Could not load the plants to review. Check your connection and try again.", "error");
    }
  };
  const confirmMarkAll = async () => {
    const send = markAll.items.filter((i) => i.decision).map((i) => ({ plantId: i.plantId, decision: i.decision.decision }));
    setMarkAll((m) => ({ ...m, status: "saving" }));
    try {
      await bulkDecisions(userId, projectId, populationId, { items: send });
      setMarkAll({ status: "idle", items: [] });
      data.reload();
      showToast(`${send.length} plants marked as reviewed.`);
    } catch (err) {
      setMarkAll((m) => ({ ...m, status: "confirm", error: describeBulkError(err) }));
    }
  };

  const refresh = () => {
    setRefreshLocked(true);
    setTimeout(() => setRefreshLocked(false), 2000);
    data.reload();
  };

  // ---- derived ----
  const manual = ranking ? isManualMode(ranking) : false;
  const reason = ranking ? emptyReason(ranking) : null;
  const cutTab = view.list === "cut";
  const stale = view.show !== "any" && items.some((i) => !matchesFilter(i, view.show));
  const flaggedSelected = items.some((i) => selected.has(i.plantId) && i.decision?.rankingChanged);
  const busy = data.refreshing;

  const toggleOne = (id) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = (checked) => setSelected(checked ? new Set(items.map((i) => i.plantId)) : new Set());

  const onPage = (page) => {
    data.goToPage(page);
    setTimeout(() => {
      summaryRef.current?.scrollIntoView?.({ block: "start" });
      summaryRef.current?.focus();
    }, 0);
  };
  const onShowMore = () => {
    lengthBefore.current = items.length;
    data.loadMore();
  };

  const from = isMobile ? (items.length ? 1 : 0) : (data.page - 1) * pageSize + (items.length ? 1 : 0);
  const to = isMobile ? items.length : (data.page - 1) * pageSize + items.length;
  const remaining = Math.max(0, data.total - items.length);

  // ---- what to show ----
  let body;
  if (data.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading" sx={{ display: "grid", gap: 1.5 }}>
        <Skeleton variant="rounded" height={isMobile ? 120 : 44} />
        {Array.from({ length: isMobile ? 3 : 8 }).map((_, i) => (
          <Skeleton key={i} variant="rounded" height={isMobile ? 160 : 56} />
        ))}
      </Box>
    );
  } else if (data.status === "error") {
    const e = data.error;
    body = (
      <Alert
        severity={e.kind === "rate" ? "warning" : "error"}
        action={
          e.kind === "not-found" ? (
            <Button color="inherit" component={RouterLink} to={linesPath} sx={{ minHeight: 44 }}>Back to Lines</Button>
          ) : e.kind === "forbidden" ? null : (
            <Button color="inherit" onClick={data.retry} sx={{ minHeight: 44 }}>Retry</Button>
          )
        }
      >
        {e.message}
      </Alert>
    );
  } else {
    const list = items.length > 0 && (
      isMobile ? (
        <Box component="ul" aria-busy={busy} sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, opacity: busy ? 0.6 : 1 }}>
          {items.map((item) => (
            <PlantCard key={item.plantId} item={item} ranking={ranking} units={units} manual={manual} cutTab={cutTab} state={rowStates[item.plantId]} {...handlers} />
          ))}
        </Box>
      ) : (
        <Box ref={listRef}>
          <PlantsTable
            items={items}
            ranking={ranking}
            units={units}
            manual={manual}
            cutTab={cutTab}
            rowStates={rowStates}
            selected={selected}
            onToggle={toggleOne}
            onToggleAll={toggleAll}
            page={data.page}
            rowsPerPage={rowsPerPage}
            total={data.total}
            onPage={onPage}
            onRowsPerPage={(n) => setRowsPerPage(n)}
            busy={busy}
            {...handlers}
          />
          {selected.size > 0 && (
            <BulkBar
              count={selected.size}
              hasFlagged={flaggedSelected}
              busy={bulk.busy}
              error={bulk.error}
              onDecide={(d) => runBulk("set", d)}
              onReview={() => runBulk("review")}
              onClear={() => setSelected(new Set())}
              onRetry={() => bulk.retry?.()}
            />
          )}
        </Box>
      )
    );

    let panel = null;
    if (reason === "no-plants" || reason === "all-cut") {
      if (!(reason === "all-cut" && cutTab)) {
        panel = <ReasonPanel reason={reason} ranking={ranking} targetsTo={targetsTo} scoreTo={scoreTo} linesTo={linesPath} linkState={linkState} onSeeCut={() => setView({ list: "cut", show: "any" })} />;
      }
    } else if (cutTab && ranking.cutCount === 0) {
      panel = <NoCutPanel onBack={() => setView({ list: "ranked" })} />;
    } else if (items.length === 0 && view.show !== "any") {
      panel = <NoMatchPanel show={view.show} onShowAll={() => setView({ show: "any" })} />;
    }
    const manualPanel = reason && reason !== "no-plants" && reason !== "all-cut" ? (
      <ReasonPanel reason={reason} ranking={ranking} targetsTo={targetsTo} scoreTo={scoreTo} linesTo={linesPath} linkState={linkState} />
    ) : null;
    const hideList = reason === "no-plants" || (reason === "all-cut" && !cutTab) || (cutTab && ranking.cutCount === 0);

    body = (
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "minmax(0, 1fr)" }}>
        <RankingNotice ranking={ranking} cuts={projectTraits.status === "ready" ? cuttingCount(projectTraits.traits) : undefined} targetsTo={targetsTo} targetsState={linkState} scoreTo={scoreTo} hide={Boolean(reason)} />
        {reason !== "no-plants" && <DecisionTiles ranking={ranking} show={view.show} onShow={(show) => setView({ show })} isMobile={isMobile} />}
        {data.refreshing && <LinearProgress aria-label="Loading" />}
        {manualPanel}
        {!hideList && ranking.cutCount > 0 && (
          <Tabs value={cutTab ? "cut" : "ranked"} onChange={(e, v) => setView({ list: v })} variant={isMobile ? "fullWidth" : "standard"} aria-label="Plants list">
            <Tab value="ranked" label={`Ranked ${ranking.rankedCount}`} sx={{ minHeight: 48 }} />
            <Tab value="cut" label={`Cut ${ranking.cutCount}`} sx={{ minHeight: 48 }} />
          </Tabs>
        )}
        {!hideList && !manual && !cutTab && (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <TextField select size="small" label="Sort" value={view.sort} onChange={(e) => setView({ sort: e.target.value })} SelectProps={{ native: true }} sx={{ minWidth: 160, "& .MuiInputBase-root": { minHeight: 44 } }}>
              <option value="rank">Best first</option>
              <option value="tag">Tag order</option>
            </TextField>
            <ScoreInfoButton />
            {!isMobile && <ShortcutsButton />}
          </Box>
        )}
        {!hideList && (manual || cutTab) && !isMobile && (
          <Box sx={{ display: "flex", justifyContent: "flex-end" }}><ShortcutsButton /></Box>
        )}
        {panel}
        {stale && (
          <Alert severity="info" role="status" action={<Button color="inherit" disabled={refreshLocked} onClick={refresh} sx={{ minHeight: 44 }}>Refresh list</Button>}>
            Your changes are saved. This list still shows plants that no longer match.
          </Alert>
        )}
        {view.show === "review" && !cutTab && data.total >= 2 && (
          <Box>
            <Button variant="outlined" disabled={markAll.status === "loading"} onClick={startMarkAll} startIcon={markAll.status === "loading" ? <CircularProgress size={16} /> : null} sx={{ minHeight: 44 }}>
              {`Mark all ${data.total} as reviewed`}
            </Button>
          </Box>
        )}
        {!hideList && (
          <Typography component="h2" ref={headingRef} tabIndex={-1} sx={srOnlySx}>Plants</Typography>
        )}
        {!hideList && items.length > 0 && (
          <Typography ref={summaryRef} tabIndex={-1} variant="body2" color="text.secondary" sx={{ outline: "none" }}>
            {`Showing ${from} to ${to} of ${data.total}`}
          </Typography>
        )}
        {!hideList && list}
        {isMobile && !hideList && remaining > 0 && (
          <Box sx={{ display: "grid", gap: 1, justifyItems: "center" }}>
            <Button variant="outlined" fullWidth disabled={data.loadingMore} onClick={onShowMore} sx={{ minHeight: 48 }}>
              {`Show ${Math.min(PHONE_PAGE_SIZE, remaining)} more (${remaining} left)`}
            </Button>
            {data.moreError && <Alert severity="error" sx={{ width: "100%" }}>Could not load more plants. Check your connection and try again.</Alert>}
            <Typography variant="body2" color="text.secondary">{`Showing ${items.length} of ${data.total}`}</Typography>
          </Box>
        )}
      </Box>
    );
  }

  const suggestDisabled = !ranking || ranking.rankedCount === 0;
  if (crossedMode) {
    return (
      <Box sx={{ minWidth: 0 }}>
        <CrossedMode
          userId={userId}
          projectId={projectId}
          populationId={populationId}
          label={populationLabel(population, line)}
          isMobile={isMobile}
          populations={overview.lines.flatMap((l) => (l.populations ?? []).map((p) => ({ id: p.id, name: [l.name, p.label, p.name].filter(Boolean).join(" · ") })))}
          onBack={() => {
            focusCrossed.current = true;
            closeSelfed();
          }}
          showToast={showToast}
          setPolite={setPolite}
        />
        <Box role="status" sx={srOnlySx}>{polite}</Box>
        <Box role="alert" sx={srOnlySx}>{assertive}</Box>
        <Toast toast={toast} onClose={closeToast} />
      </Box>
    );
  }
  if (selfedMode) {
    return (
      <Box sx={{ minWidth: 0 }}>
        <SelfedMode
          userId={userId}
          projectId={projectId}
          populationId={populationId}
          label={populationLabel(population, line)}
          isMobile={isMobile}
          onBack={() => {
            focusSelfed.current = true;
            closeSelfed();
          }}
          onReviewMaybe={() => closeSelfed({ show: "maybe" })}
          showToast={showToast}
          setPolite={setPolite}
        />
        <Box role="status" sx={srOnlySx}>{polite}</Box>
        <Box role="alert" sx={srOnlySx}>{assertive}</Box>
        <Toast toast={toast} onClose={closeToast} />
      </Box>
    );
  }
  return (
    <Box sx={{ minWidth: 0 }}>
      <SelectHeader
        isMobile={isMobile}
        projectId={projectId}
        projectName={overview.headers?.project_name}
        subtitle={populationLabel(population, line)}
        onBack={() => navigate(backTo)}
        targetsTo={targetsTo}
        targetsState={linkState}
        onSuggest={() => setSuggestOpen(true)}
        suggestDisabled={suggestDisabled}
        suggestHint="No ranked plants to suggest from."
        suggestRef={suggestRef}
        hideActions={data.status === "error"}
        showSelfed={(ranking?.decisionCounts?.keep ?? 0) > 0}
        onSelfed={openSelfed}
        selfedRef={selfedRef}
        onCrossed={openCrossed}
        crossedRef={crossedRef}
      />
      {body}

      <SuggestDialog open={suggestOpen} userId={userId} projectId={projectId} populationId={populationId} onClose={() => setSuggestOpen(false)} onApplied={onSuggestApplied} />

      <Dialog open={markAll.status === "confirm" || markAll.status === "saving"} onClose={markAll.status === "saving" ? undefined : () => setMarkAll({ status: "idle", items: [] })} aria-labelledby="mark-all-title">
        <DialogTitle id="mark-all-title">{`Mark ${markAll.items.length} plants as reviewed?`}</DialogTitle>
        <DialogContent>
          <DialogContentText>Their decisions stay the same. Only the “New data” marker goes away. This cannot be undone.</DialogContentText>
          {markAll.error && <Alert severity="error" role="alert" sx={{ mt: 1 }}>{markAll.error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button disabled={markAll.status === "saving"} onClick={() => setMarkAll({ status: "idle", items: [] })} sx={{ minHeight: 44 }}>Cancel</Button>
          <NeedsSignalButton variant="contained" disabled={markAll.status === "saving"} onClick={confirmMarkAll} sx={{ minHeight: 44 }}>Mark as reviewed</NeedsSignalButton>
        </DialogActions>
      </Dialog>

      <Box role="status" sx={srOnlySx}>{polite}</Box>
      <Box role="alert" sx={srOnlySx}>{assertive}</Box>
      <Toast toast={toast} onClose={closeToast} />
    </Box>
  );
}
