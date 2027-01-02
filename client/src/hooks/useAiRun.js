import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { cancelAiRun, retryAiRun, startPlantSuggestions } from "../services/serverCalls";
import { aiRunKey, aiRunStore } from "../libs/aiRunStore";

// The plant's AI run, kept in step with the server (see libs/aiRunStore.js for the polling rules).
//   phase   "loading" until the newest run has been read once, then "ready"
//   run     the server's AiRunDto, or null when the plant has none
//   start(), retry(), cancel()  -> { ok: true } or { ok: false, code, status } (the raw server code, never its text)
// Pass enabled=false to do nothing at all (no call, no polling).
export default function useAiRun({ userId, projectId, plantId, enabled = true }) {
  const key = aiRunKey(projectId, plantId);
  const ctx = useMemo(() => ({ userId, projectId, plantId }), [userId, projectId, plantId]);
  const subscribe = useCallback((cb) => (enabled ? aiRunStore.subscribe(key, cb) : () => {}), [enabled, key]);
  const snap = useSyncExternalStore(subscribe, () => aiRunStore.getSnapshot(key));

  useEffect(() => {
    if (enabled) aiRunStore.loadLatest(ctx);
  }, [enabled, ctx]);

  const fail = (err) => ({ ok: false, status: err?.response?.status, code: err?.response?.data?.code });

  const start = useCallback(
    async (traitIds) => {
      const gen = aiRunStore.generation();
      try {
        aiRunStore.setRun(ctx, await startPlantSuggestions(userId, projectId, plantId, traitIds), gen);
        return { ok: true };
      } catch (err) {
        return fail(err);
      }
    },
    [ctx, userId, projectId, plantId]
  );

  const retry = useCallback(
    async (runId) => {
      const gen = aiRunStore.generation();
      try {
        aiRunStore.setRun(ctx, await retryAiRun(userId, projectId, runId), gen);
        return { ok: true };
      } catch (err) {
        return fail(err);
      }
    },
    [ctx, userId, projectId]
  );

  const cancel = useCallback(
    async (run) => {
      const gen = aiRunStore.generation();
      try {
        await cancelAiRun(userId, projectId, run.id);
        aiRunStore.setRun(ctx, { ...run, status: "cancelled" }, gen);
        return { ok: true };
      } catch (err) {
        return fail(err);
      }
    },
    [ctx, userId, projectId]
  );

  return {
    phase: snap.loaded ? "ready" : "loading",
    run: snap.run ?? null,
    pollError: Boolean(snap.error),
    start,
    retry,
    cancel,
    reload: () => aiRunStore.loadLatest(ctx),
    setPending: (n) => aiRunStore.setPending(key, n),
  };
}

// For the plant list: "In queue" or "AI is looking" while a run this page knows is under way, else "Suggestions
// ready" when suggestions wait for a decision. `plant` is the server's PlantDto: each fresh copy of it brings a
// fresh pendingSuggestions, which replaces what this page counted before (the newest count wins).
export function useAiPlantChip(plant) {
  const key = aiRunKey(plant.projectId, plant.plantId);
  useEffect(() => {
    if (Number.isInteger(plant.pendingSuggestions)) aiRunStore.setPending(key, plant.pendingSuggestions);
  }, [key, plant]);
  const subscribe = useCallback((cb) => aiRunStore.subscribe(key, cb), [key]);
  const snap = useSyncExternalStore(subscribe, () => aiRunStore.getSnapshot(key));
  const status = snap.run?.status;
  // Waiting for the AI or for the daily limit to reset is still waiting in line: the AI is not looking yet.
  if (status === "queued" || status === "waiting_for_ai" || status === "paused_cap") return "In queue";
  if (status === "running") return "AI is looking";
  if (snap.pending !== undefined) return snap.pending > 0 ? "Suggestions ready" : null;
  // A run that just ended and nobody has counted yet: what it finished is the best guess.
  const finished = status === "done" || status === "done_with_errors";
  return finished && (snap.run.done ?? 0) > 0 ? "Suggestions ready" : null;
}
