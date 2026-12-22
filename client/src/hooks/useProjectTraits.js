import { useCallback, useEffect, useRef, useState } from "react";
import { getProjectTraits } from "../services/serverCalls";

// Loads a project's traits. status: "loading" | "ready" | "error".
// `setTraits` lets a screen apply a change it just made without a reload;
// `reload` refetches quietly; `retry` starts over after a failed load.
// `enabled: false` loads nothing and keeps what is loaded (a screen that works from a copy on the phone).
export default function useProjectTraits({ userId, projectId, includeArchived = false, enabled = true }) {
  const [traits, setTraits] = useState([]);
  const [status, setStatus] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const [noResponse, setNoResponse] = useState(false); // the load failed with no answer at all (no signal)
  const live = useRef({ userId, projectId });
  live.current = { userId, projectId };

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    setStatus("loading");
    setNoResponse(false);
    (async () => {
      try {
        const data = await getProjectTraits(userId, projectId, { includeArchived });
        if (cancelled) return;
        setTraits(Array.isArray(data) ? data : []);
        setStatus("ready");
      } catch (err) {
        if (cancelled) return;
        setTraits([]);
        setNoResponse(!err?.response);
        setStatus("error");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, projectId, includeArchived, attempt, enabled]);

  const reload = useCallback(async () => {
    const { userId: u, projectId: p } = live.current;
    try {
      const data = await getProjectTraits(u, p, { includeArchived });
      if (live.current.projectId === p) setTraits(Array.isArray(data) ? data : []);
    } catch (err) {
      // keep what is shown
    }
  }, [includeArchived]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { traits, setTraits, status, noResponse, reload, retry };
}
