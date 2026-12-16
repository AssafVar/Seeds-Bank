// Registers the service worker and tracks "a new version is waiting".
// Outside React; components read the state through hooks/useServiceWorkerUpdate.
// No workbox-window. A new worker never takes over by itself: the person taps
// Reload, we post the one fixed SKIP_WAITING message, and reload once.

export const UPDATE_CHECK_MS = 60 * 60 * 1000;
export const TAKEOVER_TIMEOUT_MS = 5000;
export const SW_URL = "/service-worker.js";

// Production builds only, on https or localhost, and only where workers exist.
export function canRegister({ env, nav, loc }) {
  if (env !== "production") return false;
  if (!nav || !("serviceWorker" in nav)) return false;
  const host = loc?.hostname;
  return loc?.protocol === "https:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

// status: "idle" | "waiting" | "applying" | "stuck"
export function createServiceWorkerUpdates({
  nav = typeof navigator !== "undefined" ? navigator : undefined,
  doc = typeof document !== "undefined" ? document : undefined,
  reload = () => window.location.reload(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  setRepeat = (fn, ms) => setInterval(fn, ms),
} = {}) {
  let state = { status: "idle", dismissed: false };
  const listeners = new Set();
  let registration = null;
  let reloaded = false;

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  const noteWaiting = (reg) => {
    registration = reg;
    // A first install has no controller: that is not an "update".
    if (reg.waiting && nav?.serviceWorker?.controller) {
      if (state.status === "idle") set({ status: "waiting" });
    }
  };

  function watch(reg) {
    noteWaiting(reg);
    reg.addEventListener("updatefound", () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed") noteWaiting(reg);
      });
    });
    const check = () => reg.update().catch(() => {});
    check();
    doc?.addEventListener("visibilitychange", () => {
      if (doc.visibilityState === "visible") check();
    });
    setRepeat(check, UPDATE_CHECK_MS);
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watch,
    // "Later": hide until the app is next opened (memory only, nothing stored).
    dismiss() {
      set({ dismissed: true });
    },
    // Reload: let the waiting worker take over, then reload once.
    apply() {
      const waiting = registration?.waiting;
      if (!waiting || state.status === "applying") return;
      set({ status: "applying" });
      nav.serviceWorker.addEventListener("controllerchange", () => {
        if (reloaded) return;
        reloaded = true;
        reload();
      });
      waiting.postMessage({ type: "SKIP_WAITING" });
      setTimer(() => {
        if (!reloaded) set({ status: "stuck" });
      }, TAKEOVER_TIMEOUT_MS);
    },
  };
}

export const serviceWorkerUpdates = createServiceWorkerUpdates();

export function registerServiceWorker() {
  if (
    !canRegister({
      env: process.env.NODE_ENV,
      nav: typeof navigator !== "undefined" ? navigator : undefined,
      loc: window.location,
    })
  ) {
    return;
  }
  const start = () => {
    navigator.serviceWorker
      .register(SW_URL, { scope: "/" })
      .then((reg) => serviceWorkerUpdates.watch(reg))
      .catch(() => {
        // The app works without a worker; nothing to tell the person.
      });
  };
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}
