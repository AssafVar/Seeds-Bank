import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { confirmObservation, deleteObservation, getObservations } from "../../services/serverCalls";
import useAiStatus from "../../hooks/useAiStatus";
import useAiRun from "../../hooks/useAiRun";
import { FINISHED_STATUSES, isActiveRun } from "../../libs/aiRunStore";
import { latestFor } from "../../libs/traits";
import { formatObservationValue } from "../../libs/observations";
import { ACTION_FAILED, GONE, QUEUE_FULL, START_FAILED, UNDO_MS } from "../../libs/aiPlant";

// What the plant sheet knows about the AI: the run, the account's AI state, the suggestions waiting for a
// decision and what the person did with each. Accept and Change call confirm, Reject calls DELETE after a
// short Undo window; nothing is ever accepted for the person. Everything is held in memory.
const AiContext = createContext(null);
export const usePlantAi = () => useContext(AiContext);

const AI_TYPES = ["scale", "category", "boolean"];
export const isAiTrait = (t) => Boolean(t?.aiSuggest) && !t.archived && AI_TYPES.includes(t.type);

export default function PlantAiProvider({ enabled, children, ...rest }) {
  if (!enabled) return <AiContext.Provider value={null}>{children}</AiContext.Provider>;
  return <Active {...rest}>{children}</Active>;
}

const without = (obj, key) => {
  const { [key]: gone, ...others } = obj;
  return others;
};

function Active({ userId, projectId, plant, traits, onRefresh, showToast, announce, onReviewingChange, children }) {
  const plantId = plant.plantId;
  const aiTraits = useMemo(() => traits.filter(isAiTrait), [traits]);
  const status = useAiStatus();
  const { refetch: refetchStatus } = status;
  const { phase, run, start, retry, cancel, reload, setPending } = useAiRun({ userId, projectId, plantId });
  const [items, setItems] = useState(null); // the plant's AI rows (unconfirmed and confirmed), newest first
  const [decisions, setDecisions] = useState({}); // traitId -> { kind: accepted | changed | rejected, label?, obsId?, undoable? }
  const [busy, setBusy] = useState({}); // traitId -> true while a call is out
  const [rowErrors, setRowErrors] = useState({});
  const [startError, setStartError] = useState(""); // "" | no_photos | unavailable | queue_full | failed
  const [starting, setStarting] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const mounted = useRef(true);
  const loadToken = useRef(0);
  const timers = useRef(new Map()); // observation id -> { timer, traitId } of rejects inside their Undo window
  const ctx = useRef({});
  ctx.current = { userId, projectId, plantId, showToast, onRefresh };

  const loadSuggestions = useCallback(async () => {
    const token = ++loadToken.current;
    try {
      const page = await getObservations(userId, projectId, plantId, { pageSize: 100 });
      if (mounted.current && token === loadToken.current) setItems((page?.items ?? []).filter((o) => o.source === "ai_suggested"));
    } catch {
      if (mounted.current && token === loadToken.current) setItems((prev) => prev ?? []);
    }
  }, [userId, projectId, plantId]);

  useEffect(() => {
    loadSuggestions();
  }, [loadSuggestions]);

  // Refetches the plant, so the list's "Suggestions ready" chip and latest values follow.
  const refreshPlant = useCallback(() => Promise.resolve(ctx.current.onRefresh?.()).catch(() => null), []);

  // Sends every reject still inside its Undo window now (the person asked for them).
  const flushRejects = useCallback(() => {
    const pending = timers.current;
    if (pending.size === 0) return;
    const calls = [...pending].map(([obsId, { timer }]) => {
      clearTimeout(timer);
      return deleteObservation(ctx.current.userId, ctx.current.projectId, ctx.current.plantId, obsId).then(() => true, () => false);
    });
    pending.clear();
    Promise.all(calls).then((sent) => sent.some(Boolean) && refreshPlant());
  }, [refreshPlant]);

  // `mounted` is set again at the start: StrictMode runs this effect, its cleanup and then the effect once more.
  // A window closed inside the Undo period still sends the reject the person asked for.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      flushRejects();
    };
  }, [flushRejects]);

  // The run reached an end (also when the sheet was closed meanwhile): read what it wrote.
  const runStatus = run?.status;
  const lastStatus = useRef(runStatus);
  // The run whose ending this page watched. Only then is a missing row known to mean "the AI could not tell":
  // after a reload a missing row may be one the person rejected (and so deleted), so nothing is said about it.
  const [watchedEnd, setWatchedEnd] = useState(null);
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = runStatus;
    if (before !== runStatus && isActiveRun(before) && FINISHED_STATUSES.includes(runStatus)) setWatchedEnd(run.id);
    if (before !== runStatus && runStatus && !isActiveRun(runStatus)) loadSuggestions();
    if (isActiveRun(before) && runStatus && !isActiveRun(runStatus)) refreshPlant();
    if (runStatus === "paused_cap" && before !== runStatus) refetchStatus();
  }, [runStatus, run, loadSuggestions, refetchStatus, refreshPlant]);

  const aiIds = useMemo(() => new Set(aiTraits.map((t) => t.id)), [aiTraits]);
  const pendingRows = useMemo(() => {
    const seen = new Set();
    const rows = [];
    (items ?? []).forEach((o) => {
      if (o.confirmed || !aiIds.has(o.traitId) || seen.has(o.traitId)) return;
      seen.add(o.traitId);
      rows.push(o);
    });
    return rows;
  }, [items, aiIds]);
  const pendingByTrait = useMemo(() => Object.fromEntries(pendingRows.map((o) => [o.traitId, o])), [pendingRows]);

  const waitingCount = pendingRows.filter((o) => !decisions[o.traitId]).length;
  // Only once the check is over do the suggestions waiting here mean anything to the plant list.
  useEffect(() => {
    if (items !== null && !isActiveRun(runStatus)) setPending(waitingCount);
  }, [items, waitingCount, runStatus, setPending]);
  const reviewing = waitingCount > 0;
  useEffect(() => {
    onReviewingChange?.(reviewing);
  }, [reviewing, onReviewingChange]);
  useEffect(() => () => onReviewingChange?.(false), [onReviewingChange]);

  // Rows this run wrote (newer than the run): none at all after a finished run means it judged nothing.
  const finished = FINISHED_STATUSES.includes(runStatus);
  const watched = finished && run?.id === watchedEnd;
  const runRows = useMemo(() => {
    if (!run || items === null) return [];
    const since = Date.parse(run.queuedAt);
    return items.filter((o) => aiIds.has(o.traitId) && (Number.isNaN(since) || Date.parse(o.createdAt) >= since - 1000));
  }, [run, items, aiIds]);
  const nothingJudged = watched && items !== null && runRows.length === 0 && Object.keys(decisions).length === 0;

  const cantTell = useCallback(
    (trait) => {
      if (!watched || items === null || runRows.length === 0) return false;
      if (!isAiTrait(trait) || pendingByTrait[trait.id] || decisions[trait.id]) return false;
      if (runRows.some((o) => o.traitId === trait.id) || latestFor(plant, trait.id)) return false;
      const asked = run?.traitIds ?? [];
      return asked.length === 0 || asked.includes(trait.id);
    },
    [watched, items, runRows, pendingByTrait, decisions, plant, run]
  );

  const settle = useCallback(async () => {
    await loadSuggestions();
    refreshPlant();
  }, [loadSuggestions, refreshPlant]);

  // ---- Start, retry, cancel ----
  const [focusReq, setFocusReq] = useState(null); // { kind: "panel" | "accept" | "line", traitId? }
  const requestFocus = useCallback((kind, traitId) => setFocusReq({ kind, traitId }), []);
  const clearFocus = useCallback(() => setFocusReq(null), []);

  // One place for what a refused start or retry means.
  const startFailed = useCallback(
    async (code) => {
      if (code === "ai_consent_required" || code === "consent_version") {
        await refetchStatus();
        if (mounted.current) setConsentOpen(true);
      } else if (code === "no_photos") setStartError("no_photos");
      else if (code === "ai_unavailable") setStartError("unavailable");
      else if (code === "queue_full") setStartError("queue_full");
      else if (code === "run_active") await reload(); // the server already has a run for this plant: show it
      else setStartError("failed");
    },
    [refetchStatus, reload]
  );

  const begin = useCallback(async () => {
    setStarting(true);
    setStartError("");
    const result = await start();
    if (!mounted.current) return;
    setStarting(false);
    if (result.ok) {
      flushRejects(); // a reject still inside its Undo window is sent now, so it cannot hide the new suggestion
      setDecisions({});
      setRowErrors({});
      requestFocus("panel");
      announce?.("The AI is on its way. You can close this sheet.");
      return;
    }
    await startFailed(result.code);
  }, [start, announce, flushRejects, requestFocus, startFailed]);

  // The Suggest button: asks for consent first when it was never given.
  const suggest = useCallback(() => {
    if (starting) return;
    if (!status.consent) setConsentOpen(true);
    else begin();
  }, [starting, status.consent, begin]);

  const tryAgain = useCallback(async () => {
    if (!run) return begin();
    setStarting(true);
    setStartError("");
    const result = await retry(run.id);
    if (!mounted.current) return;
    setStarting(false);
    if (result.ok) requestFocus("panel");
    else if (result.code === "nothing_to_retry") await begin();
    else await startFailed(result.code);
  }, [run, retry, begin, requestFocus, startFailed]);

  const stop = useCallback(async () => {
    if (!run) return;
    const result = await cancel(run);
    if (!mounted.current) return;
    if (result.ok) showToast?.("Cancelled.", "info");
    else showToast?.("Could not cancel. Try again.", "error");
  }, [run, cancel, showToast]);

  const checkAgain = useCallback(async () => {
    setStartError("");
    await refetchStatus();
  }, [refetchStatus]);

  // ---- Decisions ----
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const setBusyFor = useCallback((traitId, on) => {
    busyRef.current = on ? { ...busyRef.current, [traitId]: true } : without(busyRef.current, traitId);
    setBusy(busyRef.current);
  }, []);

  const fail = useCallback(
    (trait, err) => {
      if (err?.response?.status === 404) {
        setRowErrors((e) => ({ ...e, [trait.id]: GONE }));
        settle();
      } else setRowErrors((e) => ({ ...e, [trait.id]: ACTION_FAILED }));
    },
    [settle]
  );

  const accept = useCallback(
    async (trait, obs) => {
      if (busyRef.current[trait.id]) return;
      setBusyFor(trait.id, true);
      setRowErrors((e) => without(e, trait.id));
      try {
        await confirmObservation(userId, projectId, plantId, obs.id, {});
        if (!mounted.current) return;
        setDecisions((d) => ({ ...d, [trait.id]: { kind: "accepted", label: formatObservationValue(trait, obs) } }));
        announce?.(`Accepted ${trait.name}: ${formatObservationValue(trait, obs)}.`);
        requestFocus("line", trait.id);
        await settle();
      } catch (err) {
        if (mounted.current) fail(trait, err);
      } finally {
        if (mounted.current) setBusyFor(trait.id, false);
      }
    },
    [userId, projectId, plantId, announce, settle, fail, setBusyFor, requestFocus]
  );

  // `choice` is the option id (scale, category) or true / false (yes / no).
  const change = useCallback(
    async (trait, obs, choice, label) => {
      if (busyRef.current[trait.id]) return false;
      setBusyFor(trait.id, true);
      setRowErrors((e) => without(e, trait.id));
      try {
        await confirmObservation(userId, projectId, plantId, obs.id, trait.type === "boolean" ? { value: choice } : { optionId: choice });
        if (!mounted.current) return true;
        setDecisions((d) => ({ ...d, [trait.id]: { kind: "changed", label } }));
        announce?.(`Saved ${trait.name}: ${label}.`);
        requestFocus("line", trait.id);
        await settle();
        return true;
      } catch (err) {
        if (mounted.current) fail(trait, err);
        return false;
      } finally {
        if (mounted.current) setBusyFor(trait.id, false);
      }
    },
    [userId, projectId, plantId, announce, settle, fail, setBusyFor, requestFocus]
  );

  const reject = useCallback(
    (trait, obs) => {
      if (timers.current.has(obs.id)) return;
      setRowErrors((e) => without(e, trait.id));
      setDecisions((d) => ({ ...d, [trait.id]: { kind: "rejected", obsId: obs.id, undoable: true } }));
      announce?.(`Rejected the suggestion for ${trait.name}. Undo is available for a few seconds.`);
      const timer = setTimeout(async () => {
        timers.current.delete(obs.id);
        try {
          await deleteObservation(userId, projectId, plantId, obs.id);
        } catch (err) {
          if (err?.response?.status !== 404 && mounted.current) {
            setDecisions((d) => without(d, trait.id));
            setRowErrors((e) => ({ ...e, [trait.id]: ACTION_FAILED }));
            return;
          }
        }
        refreshPlant();
        if (!mounted.current) return;
        setDecisions((d) => ({ ...d, [trait.id]: { kind: "rejected", obsId: obs.id, undoable: false } }));
        loadSuggestions();
      }, UNDO_MS);
      timers.current.set(obs.id, { timer, traitId: trait.id });
    },
    [userId, projectId, plantId, announce, loadSuggestions, refreshPlant]
  );

  const undoReject = useCallback((trait) => {
    const obsId = decisionsRef.current[trait.id]?.obsId;
    const held = timers.current.get(obsId);
    if (!held) return;
    clearTimeout(held.timer);
    timers.current.delete(obsId);
    setDecisions((d) => without(d, trait.id));
    requestFocus("accept", trait.id);
  }, [requestFocus]);
  const decisionsRef = useRef(decisions);
  decisionsRef.current = decisions;

  const value = {
    status,
    run,
    phase,
    aiTraits,
    starting,
    startError,
    consentOpen,
    closeConsent: () => setConsentOpen(false),
    consentAgreed: () => {
      setConsentOpen(false);
      begin();
    },
    suggest,
    tryAgain,
    stop,
    checkAgain,
    items,
    pendingByTrait,
    waitingCount,
    decisions,
    busy,
    rowErrors,
    cantTell,
    nothingJudged,
    hasResults: finished && items !== null && runRows.length > 0,
    accept,
    change,
    reject,
    undoReject,
    plant,
    noPhotos: plant.photoCount === 0 || startError === "no_photos",
    focusReq,
    clearFocus,
    messages: { queueFull: QUEUE_FULL, failed: START_FAILED },
  };
  return <AiContext.Provider value={value}>{children}</AiContext.Provider>;
}
