import { useMemo, useSyncExternalStore } from "react";
import { EMPTY_BUNDLES } from "../libs/offlineBundles";
import useOfflineData from "./useOfflineData";

const noopSubscribe = () => () => {};
const emptySnapshot = () => EMPTY_BUNDLES;

// The signed-in user's prepared populations ("Make available offline"), from the
// offline data provider's bundle manager. Without a manager (no provider, or the
// phone cannot keep data) it is inert: nothing loaded, nothing prepared.
//   loaded            the list has been read from the phone
//   list              [{ projectId, populationId, savedAt, lastUsedAt, summary }]
//   jobs              preparations in flight or failed, by "projectId:populationId"
//   notices           bundles the 30 day sweep removed (kept in the user's own store until Got it)
//   forProject(id), find(projectId, populationId)
//   prepare({ projectId, populationId, names }), cancel(), clearJob(), remove()
//   getBundle(), touch(), dismissNotice(key), removeAll()
export default function useOfflineBundles() {
  const { bundleManager } = useOfflineData();
  const subscribe = bundleManager ? bundleManager.subscribe : noopSubscribe;
  const getSnapshot = bundleManager ? bundleManager.getSnapshot : emptySnapshot;
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return useMemo(
    () => ({
      available: Boolean(bundleManager),
      loaded: snap.loaded,
      list: snap.list,
      jobs: snap.jobs,
      notices: snap.notices,
      forProject: (projectId) => snap.list.filter((b) => b.projectId === projectId),
      find: (projectId, populationId) => snap.list.find((b) => b.projectId === projectId && b.populationId === Number(populationId)) ?? null,
      prepare: (args) => (bundleManager ? bundleManager.prepare(args) : Promise.resolve({ ok: false, kind: "unavailable" })),
      cancel: (projectId, populationId) => bundleManager?.cancel(projectId, populationId),
      clearJob: (projectId, populationId) => bundleManager?.clearJob(projectId, populationId),
      remove: async (projectId, populationId) => bundleManager?.remove(projectId, populationId),
      getBundle: async (projectId, populationId) => (bundleManager ? bundleManager.getBundle(projectId, populationId) : null),
      touch: async (projectId, populationId) => bundleManager?.touch(projectId, populationId),
      dismissNotice: (key) => bundleManager?.dismissNotice(key),
      removeAll: async () => (bundleManager ? bundleManager.removeAll() : 0),
    }),
    [bundleManager, snap]
  );
}
