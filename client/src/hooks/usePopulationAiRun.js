import { useCallback, useEffect, useRef, useState } from "react";
import { getAiRun } from "../services/serverCalls";
import { POLL_SLOW_MS, pollDelay } from "../libs/aiPopulation";

// Follows one AI run on the server (step 9). The run lives on the server, so leaving the page loses nothing;
// this hook only reads it.
//   seed      the run as last known (from a start, the population's latest run, an approve), or null
//   run       the newest copy: the poll's answer, or the seed until the first answer
//   error     "gone" (404), "denied" (401 or 403), "failed" (the last poll failed; the last copy stays), or null
//             "gone" and "denied" are final: no more reads, not even on focus or online.
//   refresh() read it now
// Polling rules:
//   every 5 s while the run is active (queued, running); every 30 s while waiting_for_ai or paused_cap;
//   none on a terminal status; none while the tab is hidden; an immediate read when the tab is shown again,
//   gets focus, or the phone comes back online. After 3 failed reads in a row the wait is 30 s.
// Nothing is kept in browser storage.
export default function usePopulationAiRun({ userId, projectId, seed }) {
  const [state, setState] = useState({ seed, run: null });
  const [error, setError] = useState(null);
  const refreshRef = useRef(() => {});

  // A new seed (a start, a retry) replaces what was followed before.
  if (state.seed !== seed) setState({ seed, run: null });

  const runId = seed?.id ?? null;

  useEffect(() => {
    if (!runId || !userId || !projectId) return undefined;
    let cancelled = false;
    let timer = null;
    let inFlight = false;
    let status = seed.status;
    let final = false;
    let failures = 0;

    const clear = () => {
      clearTimeout(timer);
      timer = null;
    };
    const schedule = () => {
      clear();
      const delay = pollDelay(status);
      if (delay === null || document.hidden || cancelled || final) return;
      timer = setTimeout(poll, failures >= 3 ? POLL_SLOW_MS : delay);
    };
    async function poll() {
      clear();
      if (inFlight || cancelled || final) return;
      inFlight = true;
      try {
        const next = await getAiRun(userId, projectId, runId);
        if (cancelled) return;
        if (next && typeof next === "object") {
          status = next.status;
          setState((s) => (s.seed === seed ? { seed, run: next } : s));
          setError(null);
          failures = 0;
        }
      } catch (err) {
        if (cancelled) return;
        const code = err?.response?.status;
        if (code === 404 || code === 401 || code === 403) {
          final = true;
          setError(code === 404 ? "gone" : "denied");
          return;
        }
        failures += 1;
        setError("failed");
      } finally {
        inFlight = false;
      }
      schedule();
    }
    const wake = () => {
      if (document.hidden || final || pollDelay(status) === null) return;
      poll();
    };
    const onVisibility = () => {
      if (document.hidden) clear();
      else wake();
    };
    refreshRef.current = () => {
      if (!cancelled && !final) poll();
    };

    setError(null);
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    return () => {
      cancelled = true;
      clear();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
    };
  }, [runId, seed, userId, projectId]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { run: state.seed === seed && state.run ? state.run : seed, error, refresh };
}
