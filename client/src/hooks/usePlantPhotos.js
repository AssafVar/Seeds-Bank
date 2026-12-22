import { useCallback, useEffect, useRef, useState } from "react";
import { getPlantPhotos } from "../services/serverCalls";
import { usePhotoEvents, usePhotos, useUploadTiles } from "../components/photos/photosContext";
import { sortPhotos } from "../libs/photos";
import useAuth from "./useAuth";

// One plant's photos: the saved list (status: loading | ready | error | gone) and the
// pictures on their way up, from the shared upload queue. The single capture and upload
// path: the plant sheet uses it, and the Score session too, with `traitId` and `takenOn`
// so a photo taken while scoring arrives linked to the trait and dated like the values.
// `lazy` (the Score session): the list is not fetched while `expected` (the plant's photo count)
// is 0, and when it is, only after LAZY_DELAY_MS, so a quick sweep over plants asks for nothing.
export const LAZY_DELAY_MS = 300;

export default function usePlantPhotos({ userId, projectId, plantId, tag, traitId, takenOn, session, lazy = false, expected = 0 }) {
  const shared = usePhotos();
  // A login that has run out makes no call at all (it would only be refused): the list is not asked for.
  const expired = useAuth()?.activeUser?.expired === true;
  const tiles = useUploadTiles(projectId, plantId);
  const key = `${projectId}:${plantId}`;
  const [raw, setRaw] = useState({ key, status: lazy && !expected ? "ready" : "loading", photos: [] });
  // A state that belongs to the plant before this one is never shown for the new one.
  const state = raw.key === key ? raw : { status: lazy && !expected ? "ready" : "loading", photos: [] };
  const setState = useCallback((next) => setRaw((prev) => ({ key, ...(typeof next === "function" ? next(prev.key === key ? prev : { status: "loading", photos: [] }) : next) })), [key]);
  const expectedRef = useRef(expected);
  expectedRef.current = expected;
  const [previews, setPreviews] = useState({});
  const [added, setAdded] = useState(null); // the photo that was just saved, for the announcement
  const live = useRef(true);

  const load = useCallback(async () => {
    if (expired) {
      if (live.current) setState({ status: "error", photos: [] });
      return;
    }
    try {
      const got = sortPhotos(await getPlantPhotos(userId, projectId, plantId));
      if (live.current) setState({ status: "ready", photos: got });
    } catch (err) {
      if (!live.current) return;
      setState({ status: [403, 404].includes(err?.response?.status) ? "gone" : "error", photos: [] });
    }
  }, [userId, projectId, plantId, setState, expired]);

  useEffect(() => {
    live.current = true;
    if (lazy && !expectedRef.current) {
      setState({ status: "ready", photos: [] });
      return () => {
        live.current = false;
      };
    }
    setState({ status: "loading", photos: [] });
    // Lazy: wait, and drop the request when the plant changes again before the wait is over.
    const timer = lazy ? setTimeout(load, LAZY_DELAY_MS) : null;
    if (!lazy) load();
    return () => {
      live.current = false;
      clearTimeout(timer);
    };
  }, [load, lazy, setState]);

  usePhotoEvents((e) => {
    if (e.projectId !== projectId || e.plantId !== plantId) return;
    if (e.kind === "list") setState({ status: "ready", photos: sortPhotos(e.photos) });
    if (e.kind === "added") {
      setState((s) => (s.photos.some((p) => p.photoId === e.photo.photoId) ? s : { status: s.status === "gone" ? s.status : "ready", photos: sortPhotos([...s.photos, e.photo]) }));
      if (e.preview) setPreviews((p) => ({ ...p, [e.photo.photoId]: e.preview }));
      setAdded(e.photo.photoId);
    }
  });

  // A picture refused because the plant is full: the list is out of date, fetch it again.
  const limitTile = tiles.find((t) => t.key === "photo_limit")?.id;
  useEffect(() => {
    if (limitTile) load();
  }, [limitTile, load]);

  // `target` ({ plantId, tag }) files the pictures under the plant that was tapped, which may no
  // longer be the current one when a slow camera returns.
  const addFiles = useCallback(
    (files, target) => shared?.queue.add({ userId, projectId, plantId: target?.plantId ?? plantId, tag: target?.tag ?? tag, traitId, takenOn, ...(session ? { session } : {}) }, files) ?? [],
    [shared, userId, projectId, plantId, tag, traitId, takenOn, session]
  );

  return {
    ...state,
    previews,
    added,
    tiles,
    // Not an error: the saved photos cannot be listed without a login (the screens say so calmly).
    needsSignal: expired,
    reload: load,
    addFiles,
    retry: (id) => shared?.queue.retry(id),
    remove: (id) => shared?.queue.remove(id),
  };
}
