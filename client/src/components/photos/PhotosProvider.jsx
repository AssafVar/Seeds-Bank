import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getPhotoUrls, uploadPlantPhoto } from "../../services/serverCalls";
import { createPhotoUrlStore } from "../../libs/photoUrlStore";
import { createUploadQueue } from "../../libs/photoUploadQueue";
import useAuth from "../../hooks/useAuth";
import { PhotosContext } from "./photosContext";
import PhotoViewer from "./PhotoViewer.jsx";
import Toast, { useToast } from "../common/Toast.jsx";

// One link cache, one upload queue and one viewer for the whole signed-in app, so a
// picture on its way keeps going when the plant sheet closes or the page changes.
export default function PhotosProvider({ children }) {
  const [viewer, setViewer] = useState(null);
  const { toast, showToast, closeToast } = useToast();

  // Made in an effect, and torn down by its cleanup: when the account changes or the app unmounts,
  // every cached link goes and every queued or in-flight picture is dropped (also under StrictMode,
  // which runs the effect twice).
  const userId = useAuth()?.activeUser?.userId ?? null;
  const userRef = useRef(userId);
  userRef.current = userId;
  const [base, setBase] = useState(null);
  useEffect(() => {
    const urls = createPhotoUrlStore({
      fetchUrls: (ctx, ids, size) => getPhotoUrls(ctx.userId, ctx.projectId, { photoIds: ids, size }),
    });
    const queue = createUploadQueue({
      getUserId: () => userRef.current,
      upload: (ctx, data, { onProgress, signal }) => uploadPlantPhoto(ctx.userId, ctx.projectId, ctx.plantId, data, { onUploadProgress: onProgress, signal }),
    });
    const listeners = new Set();
    const events = {
      emit: (event) => listeners.forEach((fn) => fn(event)),
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    setBase({ urls, queue, events });
    return () => {
      queue.dispose();
      urls.clear();
      listeners.clear();
      setBase(null);
    };
  }, []);

  useEffect(
    () =>
      base?.queue.onSaved((tile, photo) => {
        base.events.emit({ kind: "added", projectId: tile.projectId, plantId: tile.plantId, photo, preview: tile.preview, tag: tile.tag, session: tile.session ?? null, droppedTrait: tile.droppedTrait ?? null });
      }),
    [base]
  );

  const openViewer = useCallback((request) => setViewer({ ...request, opener: request.opener ?? document.activeElement }), []);
  const closeViewer = useCallback(() => setViewer(null), []);
  const onGone = useCallback(() => {
    setViewer(null);
    showToast("This plant is no longer available.", "error");
  }, [showToast]);
  const value = useMemo(() => (base ? { ...base, openViewer, closeViewer } : null), [base, openViewer, closeViewer]);

  return (
    <PhotosContext.Provider value={value}>
      {children}
      {base && viewer && <PhotoViewer key={`${viewer.projectId}:${viewer.plantId}`} {...viewer} onClose={closeViewer} onGone={onGone} />}
      <Toast toast={toast} onClose={closeToast} />
    </PhotosContext.Provider>
  );
}
