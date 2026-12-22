// The photo upload queue. It lives above the pages (see PhotosProvider), so closing
// the plant sheet or moving to another page does not cancel a picture on its way.
//
// One upload at a time (the server decodes one picture per user), at least 3 s between
// starts (20 uploads a minute), the same photoId on every retry, and up to 3 automatic
// retries for "busy", "slow down" and "no signal". A picture stays here, in memory,
// until it is saved or the breeder removes it.
//
// With a `store` (PR 7c) the shrunk picture is also written to the phone, per signed-in
// user, as soon as it is ready; it leaves the phone only when the server has it or the
// breeder discards it. A restart brings it back through `restore`. With a `gate` the
// queue sends only while the gate is open (signal, signed in); while it is shut the
// picture waits as "queued" and no retry is counted.
import { MAX_AUTO_RETRIES, MAX_FILE_BYTES, UPLOAD_ERRORS, describeUploadError, isJpegBytes, newPhotoId, prepareImage, readAsDataUrl, todayLocal } from "./photos";

export const MIN_GAP_MS = 3000;
export const PARKED_RECHECK_MS = 60000;
// A parked queue (the server said "sign in", or there was no answer at all) looks again by itself a few
// times, a little later each time, then waits for something real (signal back, a sign-in, Send now).
export const MAX_PARK_RECHECKS = 6;
export const PARKED_RECHECK_MAX_MS = 10 * 60000;
const FULL_TILE_LINGER_MS = 5000;
const PHONE_FULL = { key: "phone_full", short: "Phone is full", exhausted: "This phone has no room left for the picture. Free some space, then try again.", retry: true };

// Tile statuses: preparing | ready | uploading | processing | waiting | failed | queued.
// `queued` = safe here, waiting for the gate (no signal, signed out) or for a restart to finish.
// getUserId: who is signed in right now; a picture that belongs to someone else is never sent.
// gate(): true while a send may start. onAuth(reason): the server turned the token down (401) or the
// route's account (403): the picture stays, the owner of the queue handles the sign-in.
// store: { persist(record), markSent(id), markAttention(id, { code, message }), requeue(id), discard(id),
//          update(id, patch) }, every call bound to the signed-in user.
export function createUploadQueue({
  upload,
  getUserId = null,
  gate = null,
  onAuth = null,
  store = null,
  prepare = prepareImage,
  toPreview = readAsDataUrl,
  newId = newPhotoId,
  now = () => Date.now(),
  today = todayLocal,
}) {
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
  let parked = false; // the server said "sign in": nothing is sent until wake()
  let parkChecks = 0; // timed looks since the last real progress, capped by MAX_PARK_RECHECKS
  const quiet = (promise) => Promise.resolve(promise).catch(() => {});
  const gateOpen = () => !parked && (gate ? Boolean(gate()) : true);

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
        persisted: false,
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
      if (t.persisted) {
        quiet(store.requeue(t.storeId));
        patch(id, { status: gateOpen() ? "ready" : "queued", attempt: 0, message: "", short: "", retryAt: null });
        pump();
        return;
      }
      patch(id, { status: store || !t.blob ? "preparing" : gateOpen() ? "ready" : "queued", attempt: 0, message: "", short: "", retryAt: null });
      if (store || !t.blob) prepareNext();
      else pump();
    },

    // The breeder removed the picture (a failed tile). A copy kept on the phone goes with it.
    remove(id) {
      const t = find(id);
      dropTile(id);
      if (t?.persisted) quiet(store.discard(t.storeId));
    },

    // The gate may have opened (signal is back, the person signed in again): carry on.
    wake() {
      if (disposed) return;
      parkChecks = 0; // a real event (signal, sign-in, Send now) gives the allowance back
      resume();
    },

    // Brings back what the phone holds for the signed-in user (call once after the store opens).
    // `records`: [{ id, userId, plantTag, projectId, plantId, status, lastError, payload, blob: { bytes, type } }].
    // A record of another user, or a blob that is not a small JPEG, is skipped, never shown or sent.
    async restore(records) {
      const result = { restored: 0, skipped: 0 };
      const me = getUserId ? getUserId() : null;
      for (const record of records ?? []) {
        if (disposed) break;
        const photoId = record?.payload?.photoId ?? record?.id;
        const bytes = record?.blob?.bytes;
        const size = bytes?.byteLength ?? 0;
        if (!me || record?.userId !== me || !record?.id || !photoId) {
          result.skipped += 1;
          continue;
        }
        if (tiles.some((t) => t.storeId === record.id || t.id === photoId)) continue;
        if (record.blob?.type !== "image/jpeg" || size <= 0 || size > MAX_FILE_BYTES || !isJpegBytes(bytes)) {
          result.skipped += 1;
          // No tile can show it, and nothing can send it: park it in "Needs your attention" so it is
          // listed and can be discarded, never left waiting for ever. (Already parked there: left alone.)
          if (store && record.status !== "attention") quiet(store.markAttention(record.id, { code: "damaged", message: "This picture on the phone is damaged." }));
          continue;
        }
        const blob = new Blob([bytes], { type: "image/jpeg" });
        const preview = await toPreview(blob).catch(() => null);
        if (disposed) break;
        if (tiles.some((t) => t.storeId === record.id)) continue;
        const attention = record.status === "attention";
        const info = UPLOAD_ERRORS[record.lastError?.code] ?? UPLOAD_ERRORS.failed;
        tiles = [
          ...tiles,
          {
            id: photoId,
            storeId: record.id,
            userId: record.userId,
            projectId: record.projectId,
            plantId: record.plantId,
            tag: record.plantTag ?? "",
            traitId: record.payload?.traitId ?? undefined,
            takenOn: record.payload?.takenOn ?? today(),
            session: null,
            file: null,
            blob,
            preview,
            persisted: true,
            progress: 0,
            attempt: 0,
            conflictRetried: false,
            retryAt: null,
            status: attention ? "failed" : gateOpen() ? "ready" : "queued",
            key: attention ? (record.lastError?.code ?? "failed") : undefined,
            message: attention ? info.exhausted ?? info.message : "",
            short: attention ? info.short : "",
            retry: attention ? true : false,
          },
        ];
        result.restored += 1;
      }
      emit();
      pump();
      return result;
    },

    // The provider is going away (sign-out, another account): stop everything, keep nothing.
    dispose() {
      disposed = true;
      parked = false;
      parkChecks = 0;
      [...timers.keys()].forEach(clearTimer);
      controllers.forEach((c) => c.abort());
      controllers.clear();
      tiles = [];
      savedListeners.clear();
      emit();
      listeners.clear();
    },
  };

  // Park: stop sending and look again later, a little later each time, at most MAX_PARK_RECHECKS in a row.
  function park(delayMs) {
    parked = true;
    clearTimer("parked");
    if (parkChecks >= MAX_PARK_RECHECKS) return;
    const wait = Math.min(PARKED_RECHECK_MAX_MS, delayMs * 2 ** parkChecks);
    parkChecks += 1;
    later("parked", wait, resume);
  }

  // What wake() does, without giving the allowance back (the timer calls this one).
  function resume() {
    if (disposed) return;
    parked = false;
    clearTimer("parked");
    if (!gateOpen()) return;
    tiles = tiles.map((t) => (t.status === "queued" ? { ...t, status: "ready" } : t));
    emit();
    pump();
  }

  // Leaves memory only; what the phone keeps is not touched.
  function dropTile(id) {
    clearTimer(id);
    controllers.get(id)?.abort();
    controllers.delete(id);
    tiles = tiles.filter((t) => t.id !== id);
    emit();
  }

  // Shrinking happens one picture at a time, so a phone holds one decoded bitmap. With a store the
  // shrunk picture is then written to the phone; the original file is dropped either way.
  async function prepareNext() {
    if (preparing) return;
    const t = tiles.find((x) => x.status === "preparing");
    if (!t) return;
    preparing = true;
    try {
      const blob = t.blob ?? (await prepare(t.file)).blob;
      const preview = t.preview ?? (await toPreview(blob).catch(() => null));
      if (!disposed && find(t.id)) {
        patch(t.id, { blob, preview, file: null });
        let persisted = false;
        let full = false;
        let storeId;
        if (store) {
          try {
            storeId = t.id;
            await store.persist({ id: t.id, userId: t.userId, projectId: t.projectId, plantId: t.plantId, tag: t.tag, takenOn: t.takenOn, traitId: t.traitId ?? null, blob });
            persisted = true;
          } catch (err) {
            if (err?.name === "OfflineStorageFullError" && find(t.id)) {
              patch(t.id, { status: "failed", key: PHONE_FULL.key, message: PHONE_FULL.exhausted, short: PHONE_FULL.short, retry: true });
              full = true;
            }
            // The phone cannot keep it (storage unavailable): it still goes out from memory.
          }
        }
        const current = disposed || full ? null : find(t.id);
        if (!current) {
          // Removed while it was being written: the copy on the phone goes too.
          if (persisted && !disposed) quiet(store.discard(storeId));
        } else {
          patch(t.id, { persisted, storeId: persisted ? storeId : undefined, status: gateOpen() ? "ready" : "queued" });
        }
      }
    } catch (err) {
      if (!disposed && find(t.id)) fail(t.id, describeUploadError(err));
    } finally {
      preparing = false;
    }
    prepareNext();
    pump();
  }

  function fail(id, info) {
    const t = find(id);
    patch(id, { status: "failed", key: info.key, message: info.exhausted, short: info.short, retry: info.retry, retryAt: null });
    if (t?.persisted) {
      // Kept on the phone and shown in the "On this phone" sheet until the breeder retries or discards it.
      quiet(store.markAttention(t.storeId, { code: info.key, message: info.exhausted }));
      return;
    }
    if (info.key === "photo_limit") later(id, FULL_TILE_LINGER_MS, () => queue.remove(id));
  }

  // While the gate is shut every waiting picture is "queued"; nothing is tried and nothing is counted.
  function holdIfShut() {
    if (gateOpen()) return true;
    if (tiles.some((t) => t.status === "ready")) {
      tiles = tiles.map((t) => (t.status === "ready" ? { ...t, status: "queued" } : t));
      emit();
    }
    return false;
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      for (;;) {
        if (disposed) break;
        const t = tiles.find((x) => x.status === "ready");
        if (!t) break;
        if (!holdIfShut()) break;
        const wait = lastStart + MIN_GAP_MS - now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (disposed) break;
        if (find(t.id)?.status !== "ready") continue;
        if (!holdIfShut()) break;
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
      dropTile(id); // memory only: the copy on the phone belongs to its owner and stays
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
      parkChecks = 0;
      const done = find(id);
      if (!done) return;
      tiles = tiles.filter((x) => x.id !== id);
      emit();
      if (done.persisted) quiet(store.markSent(done.storeId));
      savedListeners.forEach((fn) => fn(done, photo));
    } catch (err) {
      controllers.delete(id);
      if (disposed || !find(id)) return;
      const current = find(id);
      const http = err?.response?.status;
      if ((http === 401 || http === 403) && onAuth) {
        // The sign-in is no good (401) or is for another account than the route's (403): keep the
        // picture, count nothing, and wait until the person signs in again.
        park(PARKED_RECHECK_MS);
        patch(id, { status: "queued", progress: 0 });
        onAuth(http === 401 ? "unauthorized" : "forbidden");
        return;
      }
      if (!err?.response && current.persisted && err?.code !== "ERR_CANCELED") {
        // No answer at all: the phone has it, so wait for signal instead of using up the retries.
        park(PARKED_RECHECK_MS / 2);
        patch(id, { status: "queued", progress: 0 });
        return;
      }
      const info = describeUploadError(err, current.attempt);
      if (info.key === "photo_id_conflict" && !current.conflictRetried) {
        // The id is taken by another picture: a new id, once, silently.
        const renamed = newId();
        if (current.persisted) {
          // The new id must reach the phone's copy before anything is sent with it, or a restart could
          // upload the same picture twice (old id and new id). If it cannot be written, keep the picture
          // from sending again: it needs attention.
          try {
            await store.update(current.storeId, { photoId: renamed });
          } catch (updateError) {
            if (disposed || !find(id)) return;
            fail(id, { key: "photo_id_conflict", ...UPLOAD_ERRORS.photo_id_conflict, exhausted: UPLOAD_ERRORS.photo_id_conflict.message });
            return;
          }
          if (disposed || !find(id)) return;
        }
        tiles = tiles.map((x) => (x.id === id ? { ...x, id: renamed, conflictRetried: true, status: "ready" } : x));
        emit();
        return;
      }
      if ((info.key === "trait_archived" || info.key === "trait_not_found") && current.traitId != null) {
        // The trait is gone or archived: do not strand the picture. Drop the link and send it once more.
        tiles = tiles.map((x) => (x.id === id ? { ...x, traitId: null, droppedTrait: info.key, status: "ready" } : x));
        emit();
        if (current.persisted) quiet(store.update(current.storeId, { traitId: null }));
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
