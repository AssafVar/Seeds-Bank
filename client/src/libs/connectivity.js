// Connectivity status: "online" | "offline" | "checking".
//
// navigator.onLine is only a hint: false means offline at once, true is not
// believed until the server answers. Evidence comes from any successful axios
// response (online), from an axios error with no response (suspicion, so we
// probe), and from an active probe of GET /api/health. The probe counts as
// online only for HTTP 200 whose body is exactly "Healthy", so a captive-portal
// page does not pass. Nothing here ever drops or skips queued work.

export const PROBE_URL = "/api/health";
export const PROBE_BODY = "Healthy";
export const PROBE_TIMEOUT_MS = 4000;
// Re-probe delays while offline: 5, 15, 30, then every 60 s.
export const PROBE_BACKOFF_MS = [5000, 15000, 30000, 60000];

export function createConnectivity({
  fetchFn = (...args) => window.fetch(...args),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  nav = typeof navigator !== "undefined" ? navigator : undefined,
  win = typeof window !== "undefined" ? window : undefined,
  doc = typeof document !== "undefined" ? document : undefined,
  now = () => Date.now(),
} = {}) {
  let status = nav?.onLine === false ? "offline" : "online";
  let lastCheckedAt = null;
  let snapshot = { status, lastCheckedAt };
  let probeTimer = null;
  let probeInFlight = null;
  let failures = 0;
  let started = false;
  const listeners = new Set();

  const publish = (nextStatus) => {
    if (nextStatus === status) return;
    status = nextStatus;
    snapshot = { status, lastCheckedAt };
    listeners.forEach((l) => l());
  };
  const stamp = () => {
    lastCheckedAt = now();
    snapshot = { status, lastCheckedAt };
  };
  const cancelTimer = () => {
    if (probeTimer !== null) clearTimer(probeTimer);
    probeTimer = null;
  };
  const scheduleProbe = () => {
    cancelTimer();
    const delay = PROBE_BACKOFF_MS[Math.min(failures, PROBE_BACKOFF_MS.length - 1)];
    probeTimer = setTimer(() => {
      probeTimer = null;
      probe();
    }, delay);
  };

  async function runProbe() {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeout = setTimer(() => controller?.abort(), PROBE_TIMEOUT_MS);
    try {
      const response = await fetchFn(PROBE_URL, { cache: "no-store", signal: controller?.signal });
      if (response.status !== 200) return false;
      const body = await response.text();
      return body.trim() === PROBE_BODY;
    } catch (e) {
      return false;
    } finally {
      clearTimer(timeout);
    }
  }

  // Runs one probe now (shared if one is already running). Resolves the status.
  function probe() {
    if (probeInFlight) return probeInFlight;
    cancelTimer();
    if (status === "online") publish("checking");
    probeInFlight = runProbe().then((ok) => {
      probeInFlight = null;
      stamp();
      if (ok) {
        failures = 0;
        cancelTimer();
        publish("online");
      } else {
        publish("offline");
        scheduleProbe();
        failures += 1;
      }
      return status;
    });
    return probeInFlight;
  }

  const onOffline = () => {
    cancelTimer();
    publish("offline");
    scheduleProbe();
  };
  const onOnline = () => {
    failures = 0;
    probe();
  };
  const onVisible = () => {
    if (doc?.visibilityState === "visible" && status !== "online") probe();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // Attach the browser listeners. Idempotent.
    start() {
      if (started) return;
      started = true;
      win?.addEventListener("offline", onOffline);
      win?.addEventListener("online", onOnline);
      doc?.addEventListener("visibilitychange", onVisible);
      if (status === "offline") scheduleProbe();
    },
    stop() {
      started = false;
      cancelTimer();
      win?.removeEventListener("offline", onOffline);
      win?.removeEventListener("online", onOnline);
      doc?.removeEventListener("visibilitychange", onVisible);
    },
    // Any HTTP response at all proves the server is reachable.
    reportSuccess() {
      failures = 0;
      cancelTimer();
      stamp();
      publish("online");
    },
    // An axios error with no response: suspect, then check.
    report(kind) {
      if (kind === "network" && status === "online") probe();
    },
    // "Try again": probe now and resolve the resulting status.
    recheck() {
      failures = 0;
      return probe();
    },
  };
}

export const connectivity = createConnectivity();
