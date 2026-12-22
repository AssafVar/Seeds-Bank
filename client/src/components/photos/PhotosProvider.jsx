import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EXPIRED_SESSION_CODE, getPhotoUrls, uploadPlantPhoto } from "../../services/serverCalls";
import { createPhotoUrlStore } from "../../libs/photoUrlStore";
import { createUploadQueue } from "../../libs/photoUploadQueue";
import useAuth from "../../hooks/useAuth";
import useConnectivity from "../../hooks/useConnectivity";
import useOfflineData from "../../hooks/useOfflineData";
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

  // What the queue asks while it runs, always read fresh: may it send now, where is the phone's store,
  // and who handles a "sign in again" answer. A picture waits (queued) while there is no signal or no login.
  const { status } = useConnectivity();
  const offlineData = useOfflineData();
  const { photoStore, needsSignIn, signalSignIn, registerPhotoActions } = offlineData;
  const expired = useAuth()?.activeUser?.expired === true;
  const signedIn = Boolean(userId) && !expired;
  const canSend = status !== "offline" && signedIn && !needsSignIn;
  const live = useRef({});
  live.current = { canSend, photoStore, signalSignIn, expired };
  const [base, setBase] = useState(null);
  useEffect(() => {
    const urls = createPhotoUrlStore({
      // A login that has run out asks for no links (nothing is sent to the server at all).
      fetchUrls: (ctx, ids, size) =>
        live.current.expired
          ? Promise.reject(Object.assign(new Error("Your login has run out."), { code: EXPIRED_SESSION_CODE }))
          : getPhotoUrls(ctx.userId, ctx.projectId, { photoIds: ids, size }),
    });
    // Every call goes to the store that is open right now; before it opens (or when the phone cannot keep
    // data) a picture is sent from memory, as in PR 5.
    const ask = (name) => (...args) => (live.current.photoStore ? live.current.photoStore[name](...args) : Promise.reject(new Error("The phone cannot keep it.")));
    const queue = createUploadQueue({
      getUserId: () => userRef.current,
      gate: () => live.current.canSend,
      onAuth: (reason) => live.current.signalSignIn(reason),
      store: { persist: ask("persist"), markSent: ask("markSent"), markAttention: ask("markAttention"), requeue: ask("requeue"), discard: ask("discard"), update: ask("update") },
      // skipAuthRedirect: a 401 here must not clear the session; the queue keeps the picture and asks for a sign-in.
      upload: (ctx, data, { onProgress, signal }) => uploadPlantPhoto(ctx.userId, ctx.projectId, ctx.plantId, data, { onUploadProgress: onProgress, signal, skipAuthRedirect: true }),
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

  // Once the phone's store is open: bring back this user's pictures that were never sent.
  useEffect(() => {
    if (!base || !photoStore) return undefined;
    let cancelled = false;
    photoStore
      .list()
      .then((records) => (cancelled ? null : base.queue.restore(records)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [base, photoStore]);

  // Signal came back or the person signed in: carry on.
  useEffect(() => {
    if (base && canSend) base.queue.wake();
  }, [base, canSend]);

  // The sync sheet's Retry, Discard and Send now reach the photo queue through here.
  useEffect(() => {
    if (!base) return undefined;
    const tileOf = (storeId) => base.queue.getAll().find((t) => t.storeId === storeId);
    return registerPhotoActions({
      retry: (storeId) => {
        const tile = tileOf(storeId);
        if (!tile) return false;
        base.queue.retry(tile.id);
        return true;
      },
      discard: (storeId) => {
        const tile = tileOf(storeId);
        if (!tile) return false;
        base.queue.remove(tile.id);
        return true;
      },
      wake: () => base.queue.wake(),
    });
  }, [base, registerPhotoActions]);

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
