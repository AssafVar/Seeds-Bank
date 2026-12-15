import { useCallback, useEffect, useRef, useState } from "react";
import { getPlantPhotos } from "../services/serverCalls";
import { usePhotoEvents, usePhotos, useUploadTiles } from "../components/photos/photosContext";
import { sortPhotos } from "../libs/photos";

// One plant's photos: the saved list (status: loading | ready | error | gone) and the
// pictures on their way up, from the shared upload queue. The single capture and upload
// path: the plant sheet uses it, and the Score session (PR 5) will too, with `traitId`
// so a photo taken while scoring arrives linked to the trait.
export default function usePlantPhotos({ userId, projectId, plantId, tag, traitId }) {
  const shared = usePhotos();
  const tiles = useUploadTiles(projectId, plantId);
  const [state, setState] = useState({ status: "loading", photos: [] });
  const [previews, setPreviews] = useState({});
  const [added, setAdded] = useState(null); // the photo that was just saved, for the announcement
  const live = useRef(true);

  const load = useCallback(async () => {
    try {
      const got = sortPhotos(await getPlantPhotos(userId, projectId, plantId));
      if (live.current) setState({ status: "ready", photos: got });
    } catch (err) {
      if (!live.current) return;
      setState({ status: [403, 404].includes(err?.response?.status) ? "gone" : "error", photos: [] });
    }
  }, [userId, projectId, plantId]);

  useEffect(() => {
    live.current = true;
    setState({ status: "loading", photos: [] });
    load();
    return () => {
      live.current = false;
    };
  }, [load]);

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

  const addFiles = useCallback((files) => shared?.queue.add({ userId, projectId, plantId, tag, traitId }, files) ?? [], [shared, userId, projectId, plantId, tag, traitId]);

  return {
    ...state,
    previews,
    added,
    tiles,
    reload: load,
    addFiles,
    retry: (id) => shared?.queue.retry(id),
    remove: (id) => shared?.queue.remove(id),
  };
}
