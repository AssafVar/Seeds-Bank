import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import useAuth from "../../hooks/useAuth";
import useConnectivity from "../../hooks/useConnectivity";
import { createBundleManager } from "../../libs/offlineBundles";
import { createOfflineQueue } from "../../libs/offlineQueue";
import { deleteOwnOfflineDatabase } from "../../libs/offlineAccountData";
import { observationSender } from "../../libs/offlineSenders";
import { probeStorage, requestPersistence } from "../../libs/offlineStorage";
import { openForUser } from "../../libs/offlineStore";
import { MAX_FILE_BYTES, isJpegBytes, readAsDataUrl } from "../../libs/photos";
import { createSyncLoop } from "../../libs/syncLoop";
import { getOfflineBundle } from "../../services/serverCalls";
import { ALL_SENT_MS, SETTLE_MS, deriveChipState, summarizeItems } from "../../libs/syncState";
import { EMPTY_COUNTS, OfflineDataContext } from "./offlineDataContext";
import { useOfflineUi } from "./OfflineUiProvider";
import SignOutWarningDialog from "./SignOutWarningDialog";
import SyncSheet from "./SyncSheet";

const RECENT_LIMIT = 50;
const JUST_SIGNED_IN_MS = 15000;

// One per signed-in user (AppShell keys it by user id). It opens that user's
// offline store, owns the queue and the sync loop, and tells the screens what is
// waiting. It reads and sends ONLY the signed-in user's own store: another
// account on the same phone never opens it, counts it or sends it.
//
// What 7b adds on top: ScoreSession and the plant sheet call `enqueue` (phone
// first) and listen with `onResult`. What 7c adds: photo items use the same
// queue and counts. What 7d adds: bundles through the same store.
export default function OfflineDataProvider({ children, openStore = openForUser, settleMs = SETTLE_MS, sentMs = ALL_SENT_MS }) {
  const { activeUser, expireSession } = useAuth() ?? {};
  const { status, recheck } = useConnectivity();
  const { announce, notify } = useOfflineUi();

  const userId = activeUser?.userId ?? null;
  const hasToken = Boolean(activeUser?.token);
  const expired = activeUser?.expired === true;
  const offline = status === "offline";

  const [engine, setEngine] = useState(null); // { store, queue, loop } once the phone can keep data
  const [counts, setCounts] = useState(EMPTY_COUNTS);
  const [items, setItems] = useState([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [signInState, setSignInState] = useState(false); // set by a 401 / 403 from the server
  const [retryAt, setRetryAt] = useState(null);
  const [waitingVisible, setWaitingVisible] = useState(false);
  const [justSent, setJustSent] = useState(false);
  const [recentResults, setRecentResults] = useState([]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [signOutAsk, setSignOutAsk] = useState(null);

  // Latest values for the loop's conditions and the sender (they must not go stale).
  const live = useRef({});
  live.current = { userId, hasToken, token: activeUser?.token ?? null, expired, offline, needsSignIn: signInState || expired, announce, notify, expireSession, sentMs, signedInAt: activeUser?.signedInAt, waiting: counts.pending + counts.sending };
  const progressRef = useRef({ done: 0, total: 0 });
  const chipSeen = useRef(false);
  const prevPending = useRef(0);
  const firstRun = useRef(true);
  const timers = useRef({});
  const failedToken = useRef(null); // the token the server turned down (null: none, or it was already gone)
  const lastOutcome = useRef(null); // the newest run's result, read by sendNow
  const photoActions = useRef(null); // set by PhotosProvider: the photo queue's own retry and discard

  const summary = useMemo(() => summarizeItems(items), [items]);
  const needsSignIn = signInState || expired;

  // ---- open the store, build the queue and the loop (once per user) ----
  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    let opened = null;
    let loop = null;
    let queue = null;
    let unsubs = [];

    async function refreshFrom(q) {
      try {
        const list = await q.list();
        setItems(list);
        setCounts(q.getSnapshot());
      } catch (e) {
        // closed, or another user: keep what is shown
      }
    }

    function handleRunEnd(outcome, q) {
      lastOutcome.current = outcome;
      const { announce: say, expireSession: expire, sentMs: sentFor } = live.current;
      setRunning(false);
      q.nextDueAt()
        .then((due) => setRetryAt(due))
        .catch(() => {});
      if (outcome.needsSignIn) {
        failedToken.current = live.current.token;
        setSignInState(true);
        const waiting = q.getSnapshot().pending + q.getSnapshot().sending;
        say(`Sign in to send your ${waiting} waiting ${waiting === 1 ? "item" : "items"}.`);
        // The token is no good for this account: keep the id for the offline window, drop the token.
        expire?.();
        return;
      }
      const snap = q.getSnapshot();
      if (outcome.attention > 0) say(outcome.attention === 1 ? "1 item needs your attention." : `${outcome.attention} items need your attention.`);
      if (outcome.sent > 0 && snap.pending + snap.sending === 0 && snap.attention === 0 && chipSeen.current) {
        say("All sent.");
        setJustSent(true);
        clearTimeout(timers.current.sent);
        timers.current.sent = setTimeout(() => setJustSent(false), sentFor);
      }
    }

    (async () => {
      const result = await probeStorage(openStore, userId);
      if (!result.available) return;
      if (cancelled) {
        result.store.close();
        return;
      }
      const store = result.store;
      queue = createOfflineQueue({
        store,
        getUserId: () => live.current.userId,
      });
      loop = createSyncLoop({
        queue,
        sender: observationSender(() => ({ userId: live.current.userId, hasToken: live.current.hasToken })),
        canRun: ({ force = false } = {}) => {
          const l = live.current;
          return !cancelled && l.userId === store.userId && (force || !l.offline) && l.hasToken && !l.needsSignIn;
        },
        onRunStart: () => {
          const waiting = queue.getSnapshot().pending + queue.getSnapshot().sending;
          progressRef.current = { done: 0, total: waiting };
          setProgress(progressRef.current);
          setRunning(true);
          setRetryAt(null);
        },
        onRunEnd: (outcome) => handleRunEnd(outcome, queue),
        onError: () => setRunning(false),
      });
      opened = store;
      unsubs = [
        queue.subscribe(() => refreshFrom(queue)),
        queue.onResult((entry) => {
          progressRef.current = { ...progressRef.current, done: progressRef.current.done + 1 };
          setProgress(progressRef.current);
          setRecentResults((list) => [entry, ...list].slice(0, RECENT_LIMIT));
        }),
      ];
      await queue.refresh();
      await refreshFrom(queue);
      if (cancelled) return;
      // Prepared populations: the list, the 30 day sweep (bundles only), and downloads in flight.
      const bundleManager = createBundleManager({
        store,
        getUserId: () => live.current.userId,
        fetchPage: (projectId, populationId, page) => getOfflineBundle(store.userId, projectId, populationId, { page }),
        announce: (text) => live.current.announce(text),
      });
      unsubs.push(() => bundleManager.close());
      try {
        await bundleManager.sweep();
      } catch (e) {
        try {
          await bundleManager.refresh();
        } catch (e2) {
          // the list stays empty; scoring from a copy is simply not offered
        }
      }
      if (cancelled) return;
      // A phone that already holds data asks once per visit that it be kept (a refusal is shown, calmly, later).
      store
        .hasData()
        .then((has) => (has && !cancelled ? requestPersistence(userId) : null))
        .catch(() => {});
      setEngine({ store, queue, loop, bundleManager });
    })();

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
      loop?.stop();
      queue?.close();
      opened?.close();
      setEngine(null);
      setCounts(EMPTY_COUNTS);
      setItems([]);
      setRunning(false);
    };
  }, [userId, openStore]);

  // ---- derived waiting numbers ----
  const waitingNow = summary.waiting;

  // Online, a value that is sent within a moment never shows as "waiting".
  const hasWaiting = waitingNow > 0;
  useEffect(() => {
    if (!hasWaiting) {
      setWaitingVisible(false);
      return undefined;
    }
    if (offline) {
      setWaitingVisible(true);
      return undefined;
    }
    const timer = setTimeout(() => setWaitingVisible(true), settleMs);
    return () => clearTimeout(timer);
  }, [hasWaiting, offline, settleMs]);

  const chip = useMemo(
    () =>
      engine
        ? deriveChipState({
            offline,
            waiting: summary.waiting,
            attention: summary.attention,
            needsSignIn,
            running,
            progress,
            waitingVisible,
            justSent,
          })
        : null,
    [engine, offline, summary.waiting, summary.attention, needsSignIn, running, progress, waitingVisible, justSent]
  );

  // "All sent" only follows a chip the person actually saw.
  useEffect(() => {
    if (chip && chip.kind !== "sent") chipSeen.current = true;
    // Forget it only when idle: a run's last answer empties the list a moment before the run ends.
    if (!chip && !running && summary.waiting + summary.attention === 0) chipSeen.current = false;
  }, [chip, running, summary.waiting, summary.attention]);

  // ---- wake the loop ----
  useEffect(() => {
    if (!engine) return;
    const { loop } = engine;
    loop.trigger();
  }, [engine]);

  // A value was saved (waiting count went up).
  useEffect(() => {
    if (!engine) return;
    const pending = counts.pending;
    if (pending > prevPending.current) engine.loop.trigger();
    prevPending.current = pending;
  }, [engine, counts.pending]);

  // Signal came back: waiting times are forgotten.
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline && engine) engine.loop.sendNow();
    wasOffline.current = offline;
  }, [offline, engine]);

  // The tab became visible again, or the browser says it is online.
  useEffect(() => {
    if (!engine) return undefined;
    const wake = () => {
      if (document.visibilityState === "visible") engine.loop.trigger();
    };
    const online = () => engine.loop.trigger();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", online);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", online);
    };
  }, [engine]);

  // A token came back (a new login): the same user resumes, with everything intact.
  const hadToken = useRef(hasToken);
  // "Sign in to send" is not sticky: a different token than the one the server turned down (a new
  // sign-in, also one made in another tab) clears it. A user switch re-keys this whole provider.
  const token = activeUser?.token ?? null;
  useEffect(() => {
    if (token && token !== failedToken.current) {
      failedToken.current = null;
      setSignInState(false);
    }
  }, [token]);
  // The state was cleared while the token stayed (a new token replaced the one that was turned down):
  // carry on sending. (A token that came back from nothing is handled just below.)
  const wasNeedingSignIn = useRef(needsSignIn);
  useEffect(() => {
    if (wasNeedingSignIn.current && !needsSignIn && engine && hasToken && hadToken.current) engine.loop.sendNow();
    wasNeedingSignIn.current = needsSignIn;
  }, [needsSignIn, engine, hasToken]);
  useEffect(() => {
    if (!hadToken.current && hasToken) setSignInState(false);
    if (!hadToken.current && hasToken && engine) {
      const n = engine.queue.getSnapshot().pending + engine.queue.getSnapshot().sending;
      if (n > 0) {
        notify(`Signed in. Sending ${n} ${n === 1 ? "item" : "items"}.`, "success", 4000);
        announce(`Signed in. Sending ${n} ${n === 1 ? "item" : "items"}.`);
      }
      engine.loop.sendNow();
    }
    hadToken.current = hasToken;
  }, [hasToken, engine, notify, announce]);

  // First run after a fresh sign-in on this page load: say that sending started.
  useEffect(() => {
    if (!engine || !firstRun.current) return;
    firstRun.current = false;
    const age = Date.now() - (live.current.signedInAt ?? 0);
    const n = engine.queue.getSnapshot().pending + engine.queue.getSnapshot().sending;
    if (live.current.hasToken && age >= 0 && age < JUST_SIGNED_IN_MS && n > 0) {
      live.current.notify(`Signed in. Sending ${n} ${n === 1 ? "item" : "items"}.`, "success", 4000);
    }
  }, [engine]);

  useEffect(
    () => () => {
      clearTimeout(timers.current.sent);
    },
    []
  );

  // ---- actions ----
  const enqueue = useCallback(
    async (item) => {
      if (!engine) throw new Error("Offline storage is not available.");
      return engine.queue.enqueue(item);
    },
    [engine]
  );
  const cancel = useCallback(async (id) => (engine ? engine.queue.cancel(id) : { cancelled: false, reason: "unavailable" }), [engine]);
  const onResult = useCallback((fn) => (engine ? engine.queue.onResult(fn) : () => {}), [engine]);
  // Resolves { sent, status }: whether anything left the phone, and what the signal check found.
  const sendNow = useCallback(async () => {
    const count = () => (engine ? engine.queue.getSnapshot().pending + engine.queue.getSnapshot().sending : 0);
    const before = count();
    lastOutcome.current = null;
    photoActions.current?.wake();
    // Probe at once (the shown status may be stale) and try the send at once, whatever the backoff says.
    const [status] = await Promise.all([recheck(), engine ? engine.loop.sendNow() : null]);
    const out = lastOutcome.current;
    // `retried`: the attempt reached for the server and it could not be reached (no answer, 5xx, gateway).
    return { sent: count() < before || Boolean(out && out.sent > 0), status, retried: Boolean(out && out.sent === 0 && out.retried > 0) };
  }, [engine, recheck]);

  // A photo's server answer was 401 / 403 (the photo queue sends on its own): same "Sign in to send" state
  // as the value sender. The items stay as they are; expireSession re-reads the stored session itself.
  const signalSignIn = useCallback(() => {
    const { announce: say, expireSession: expire, waiting } = live.current;
    failedToken.current = live.current.token;
    setSignInState(true);
    say(`Sign in to send your ${waiting || 1} waiting ${waiting === 1 || !waiting ? "item" : "items"}.`);
    expire?.();
  }, []);

  const registerPhotoActions = useCallback((actions) => {
    photoActions.current = actions;
    return () => {
      if (photoActions.current === actions) photoActions.current = null;
    };
  }, []);

  // What the photo queue needs from the phone's store, bound to the signed-in user (the queue itself
  // refuses another user). Photos are queue items of kind "photo" with their blob.
  const photoStore = useMemo(() => {
    if (!engine) return null;
    const { queue, store } = engine;
    return {
      userId: store.userId,
      persist: async ({ id, userId: owner, projectId, plantId, tag, takenOn, traitId, blob }) => {
        if (owner !== store.userId) throw new Error("This picture belongs to another account.");
        // The same checks as when a picture is read back: a small JPEG only, by type, size and first bytes.
        if (blob.type !== "image/jpeg") throw new Error("Only a shrunk JPEG is kept.");
        if (!(blob.size > 0 && blob.size <= MAX_FILE_BYTES)) throw new Error("This picture is too large to keep.");
        const bytes = await blob.arrayBuffer();
        if (!isJpegBytes(bytes)) throw new Error("Only a shrunk JPEG is kept.");
        return queue.enqueue({ kind: "photo", id, projectId, plantId, plantTag: tag, payload: { photoId: id, takenOn, traitId }, blob: { bytes, type: blob.type } });
      },
      markSent: (id) => queue.markSent(id),
      markAttention: (id, { code, message }) => queue.markAttention(id, { code, message }),
      requeue: (id) => queue.requeue(id),
      // The person chose to throw it away (Remove / Discard): only an item that needs attention can be discarded.
      discard: async (id) => {
        if (await queue.discard(id)) return true;
        await queue.markAttention(id, { code: "removed", message: "Removed." });
        return queue.discard(id);
      },
      update: (id, patch) => queue.updatePhotoPayload(id, patch),
      // The phone's copy as a data: URL for a small thumbnail in the sheet (only a small JPEG of this user is read).
      preview: async (item) => {
        const blob = item?.blobId ? await store.getBlob(item.blobId) : null;
        if (!blob || blob.type !== "image/jpeg" || !(blob.size > 0 && blob.size <= MAX_FILE_BYTES) || !isJpegBytes(blob.bytes)) return null;
        return readAsDataUrl(new Blob([blob.bytes], { type: "image/jpeg" }));
      },
      // Every photo item of this user, with its blob, for the restore after a restart.
      list: async () => {
        const photos = await queue.list({ kind: "photo" });
        const out = [];
        for (const item of photos) {
          const blob = item.blobId ? await store.getBlob(item.blobId) : null;
          out.push({ ...item, blob: blob ? { bytes: blob.bytes, type: blob.type } : null });
        }
        return out;
      },
    };
  }, [engine]);

  const retryItem = useCallback(
    async (id) => {
      if (!engine) return false;
      const kind = (await engine.queue.list()).find((i) => i.id === id)?.kind;
      if (kind === "photo" && photoActions.current?.retry(id)) {
        announce(live.current.offline ? "Queued again. It will send when you have signal." : "Queued again. It will send now.");
        return true;
      }
      const item = await engine.queue.requeue(id);
      if (!item) return false;
      announce(live.current.offline ? "Queued again. It will send when you have signal." : "Queued again. It will send now.");
      engine.loop.trigger();
      return true;
    },
    [engine, announce]
  );
  const discardItem = useCallback(
    async (id) => {
      if (!engine) return false;
      const kind = (await engine.queue.list()).find((i) => i.id === id)?.kind;
      if (kind === "photo" && photoActions.current?.discard(id)) {
        announce("Discarded. Nothing else changed.");
        return true;
      }
      const removed = await engine.queue.discard(id);
      if (removed) announce("Discarded. Nothing else changed.");
      return removed;
    },
    [engine, announce]
  );

  // Sign-out asks first when anything is on the phone for this account. It never
  // blocks: an unreadable store still lets the person leave. Nothing is deleted.
  const confirmSignOut = useCallback(
    (proceed, { skipWarning = false } = {}) => {
      if (skipWarning || !engine) {
        proceed();
        return;
      }
      engine.queue
        .counts()
        .then((c) => {
          const n = c.pending + c.sending + c.attention + c.needsUpdate + c.corrupt;
          if (n === 0) proceed();
          else setSignOutAsk({ proceed, unreadable: false });
        })
        .catch(() => setSignOutAsk({ proceed, unreadable: true }));
    },
    [engine]
  );

  // The account was deleted on the server: this user's own offline database can
  // never be sent, so it goes. The one deliberate delete of a whole database.
  const removeOwnData = useCallback(async () => {
    if (engine) {
      engine.loop.stop();
      engine.queue.close();
      engine.store.close();
      setEngine(null);
      setCounts(EMPTY_COUNTS);
      setItems([]);
    }
    return deleteOwnOfflineDatabase(userId);
  }, [engine, userId]);
  const hasData = useCallback(async () => (engine ? engine.store.hasData() : false), [engine]);

  const value = useMemo(
    () => ({
      ready: Boolean(engine),
      userId,
      counts,
      summary,
      items,
      chip,
      needsSignIn,
      offline,
      running,
      progress,
      retryAt,
      recentResults,
      enqueue,
      cancel,
      onResult,
      sendNow,
      retryItem,
      discardItem,
      sheetOpen,
      openSheet: () => setSheetOpen(true),
      closeSheet: () => setSheetOpen(false),
      confirmSignOut,
      removeOwnData,
      hasData,
      photoStore,
      bundleManager: engine?.bundleManager ?? null,
      signalSignIn,
      registerPhotoActions,
    }),
    [photoStore, signalSignIn, registerPhotoActions, engine, userId, counts, summary, items, chip, needsSignIn, offline, running, progress, retryAt, recentResults, enqueue, cancel, onResult, sendNow, retryItem, discardItem, sheetOpen, confirmSignOut, removeOwnData, hasData]
  );

  return (
    <OfflineDataContext.Provider value={value}>
      {children}
      {engine && <SyncSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />}
      {signOutAsk && (
        <SignOutWarningDialog
          unreadable={signOutAsk.unreadable}
          onStay={() => setSignOutAsk(null)}
          onSignOut={() => {
            const { proceed } = signOutAsk;
            setSignOutAsk(null);
            proceed();
          }}
        />
      )}
    </OfflineDataContext.Provider>
  );
}
