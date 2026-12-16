// The photo upload queue. It lives above the pages (see PhotosProvider), so closing
// the plant sheet or moving to another page does not cancel a picture on its way.
//
// One upload at a time (the server decodes one picture per user), at least 3 s between
// starts (20 uploads a minute), the same photoId on every retry, and up to 3 automatic
// retries for "busy", "slow down" and "no signal". A picture stays here, in memory,
// until it is saved or the breeder removes it. PR 7 plugs the offline store in at
// `persist` (keep the blob and photoId) and uses the `queued` status.
import { MAX_AUTO_RETRIES, describeUploadError, newPhotoId, prepareImage, readAsDataUrl, todayLocal } from "./photos";

export const MIN_GAP_MS = 3000;
const FULL_TILE_LINGER_MS = 5000;

// Tile statuses: preparing | ready | uploading | processing | waiting | failed | queued (PR 7).
// getUserId: who is signed in right now; a picture that belongs to someone else is never sent.
export function createUploadQueue({ upload, getUserId = null, prepare = prepareImage, toPreview = readAsDataUrl, newId = newPhotoId, now = () => Date.now(), today = todayLocal }) {
  let tiles = []; // in the order they were added
  const listeners = new Set();
  const savedListeners = new Set();
  const timers = new Map();
  const controllers = new Map(); // photoId -> AbortController of the send in flight
  let disposed = false;
  let lastStart = 0;
  let pumping = false;
  let preparing = false;
  let snapshot = tiles;

  const emit = () => {
    snapshot = [...tiles];
    listeners.forEach((fn) => fn());
  };
  const patch = (id, changes) => {
    tiles = tiles.map((t) => (t.id === id ? { ...t, ...changes } : t));
    emit();
  };
  const find = (id) => tiles.find((t) => t.id === id);
  const clearTimer = (id) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  const later = (id, ms, fn) => {
    clearTimer(id);
    timers.set(id, setTimeout(fn, ms));
  };

  const queue = {
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getAll: () => snapshot,
    tilesFor: (projectId, plantId) => snapshot.filter((t) => t.projectId === projectId && t.plantId === plantId),
    // Called with (tile, photo) after the server saved a picture.
    onSaved(fn) {
      savedListeners.add(fn);
      return () => savedListeners.delete(fn);
    },

    // files: File[]; ctx: { userId, projectId, plantId, tag, traitId?, takenOn? }
    add(ctx, files) {
      if (disposed) return [];
      const added = files.map((file) => ({
        id: newId(), // the photoId, kept for every retry
        ...ctx,
        file,
        status: "preparing",
        progress: 0,
        blob: null,
        preview: null,
        attempt: 0,
        message: "",
        short: "",
        retry: false,
        retryAt: null,
        conflictRetried: false,
        takenOn: ctx.takenOn ?? today(),
      }));
      tiles = [...tiles, ...added];
      emit();
      prepareNext();
      return added.map((t) => t.id);
    },

    retry(id) {
      const t = find(id);
      if (!t || t.status !== "failed") return;
      clearTimer(id);
      patch(id, { status: t.blob ? "ready" : "preparing", attempt: 0, message: "", short: "", retryAt: null });
      if (t.blob) pump();
      else prepareNext();
    },

    remove(id) {
      clearTimer(id);
      controllers.get(id)?.abort();
      controllers.delete(id);
      tiles = tiles.filter((t) => t.id !== id);
      emit();
    },

    // The provider is going away (sign-out, another account): stop everything, keep nothing.
    dispose() {
      disposed = true;
      [...timers.keys()].forEach(clearTimer);
      controllers.forEach((c) => c.abort());
      controllers.clear();
      tiles = [];
      savedListeners.clear();
      emit();
      listeners.clear();
    },
  };

  // Shrinking happens one picture at a time, so a phone holds one decoded bitmap.
  async function prepareNext() {
    if (preparing) return;
    const t = tiles.find((x) => x.status === "preparing");
    if (!t) return;
    preparing = true;
    try {
      const result = await prepare(t.file);
      const preview = await toPreview(result.blob).catch(() => null);
      if (!disposed && find(t.id)) patch(t.id, { blob: result.blob, preview, status: "ready", file: null });
    } catch (err) {
      if (!disposed && find(t.id)) fail(t.id, describeUploadError(err));
    } finally {
      preparing = false;
    }
    prepareNext();
    pump();
  }

  function fail(id, info) {
    patch(id, { status: "failed", key: info.key, message: info.exhausted, short: info.short, retry: info.retry, retryAt: null });
    if (info.key === "photo_limit") later(id, FULL_TILE_LINGER_MS, () => queue.remove(id));
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      for (;;) {
        if (disposed) break;
        const t = tiles.find((x) => x.status === "ready");
        if (!t) break;
        const wait = lastStart + MIN_GAP_MS - now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (disposed) break;
        if (find(t.id)?.status !== "ready") continue;
        lastStart = now();
        await send(t.id);
      }
    } finally {
      pumping = false;
    }
  }

  async function send(id) {
    const t = find(id);
    // A picture of someone who is no longer signed in must not go out with another account's token.
    if (getUserId && t.userId !== getUserId()) {
      queue.remove(id);
      return;
    }
    const controller = new AbortController();
    controllers.set(id, controller);
    patch(id, { status: "uploading", progress: 0 });
    try {
      const photo = await upload(
        { userId: t.userId, projectId: t.projectId, plantId: t.plantId },
        { photoId: t.id, file: t.blob, takenOn: t.takenOn, traitId: t.traitId },
        {
          signal: controller.signal,
          onProgress: (event) => {
            if (!find(id)) return;
            const total = event?.total || t.blob.size;
            const pct = Math.min(100, Math.round(((event?.loaded ?? 0) / total) * 100));
            patch(id, pct >= 100 ? { status: "processing", progress: 100 } : { status: "uploading", progress: pct });
          },
        }
      );
      controllers.delete(id);
      const done = find(id);
      if (!done) return;
      tiles = tiles.filter((x) => x.id !== id);
      emit();
      savedListeners.forEach((fn) => fn(done, photo));
    } catch (err) {
      controllers.delete(id);
      if (disposed || !find(id)) return;
      const current = find(id);
      const info = describeUploadError(err, current.attempt);
      if (info.key === "photo_id_conflict" && !current.conflictRetried) {
        // The id is taken by another picture: a new id, once, silently.
        tiles = tiles.map((x) => (x.id === id ? { ...x, id: newId(), conflictRetried: true, status: "ready" } : x));
        emit();
        return;
      }
      if ((info.key === "trait_archived" || info.key === "trait_not_found") && current.traitId != null) {
        // The trait is gone or archived: do not strand the picture. Drop the link and send it once more.
        tiles = tiles.map((x) => (x.id === id ? { ...x, traitId: null, droppedTrait: info.key, status: "ready" } : x));
        emit();
        return;
      }
      if (info.auto && current.attempt < MAX_AUTO_RETRIES) {
        const attempt = current.attempt + 1;
        patch(id, { status: "waiting", key: info.key, attempt, message: info.message, short: info.short, retryAt: now() + info.delayMs, retry: true });
        later(id, info.delayMs, () => {
          if (find(id)?.status === "waiting") {
            patch(id, { status: "ready", retryAt: null });
            pump();
          }
        });
        return;
      }
      fail(id, info);
    }
  }

  return queue;
}
