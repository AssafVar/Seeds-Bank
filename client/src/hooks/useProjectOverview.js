import { useCallback, useEffect, useRef, useState } from "react";
import { getProjectOverview } from "../services/serverCalls";

// Maps a failed overview load to a state that never echoes the response body.
export const toLoadError = (err) => {
  const status = err?.response?.status;
  if (status === 403 || status === 404) return { kind: "no-access", status };
  return { kind: "failed", status: status ?? null };
};

// Loads a project's overview (header + lines) once per project id. Owned by the
// project layout, so every section of the project shares it.
// status: "loading" | "ready" | "error". `reload` refreshes quietly (no skeleton);
// `retry` starts over after a failed load.
// `enabled: false` loads nothing and stays "loading" (a screen that works from a copy
// saved on the phone, or while the login has run out, must not call the server).
export default function useProjectOverview({ userId, projectId, enabled = true }) {
  const [headers, setHeaders] = useState(null);
  const [lines, setLines] = useState([]);
  const [status, setStatus] = useState("loading");
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const live = useRef({ userId, projectId });
  live.current = { userId, projectId };

  useEffect(() => {
    // Disabled: keep what is already loaded (a screen in use must not lose its data when signal drops).
    if (!enabled) return undefined;
    let cancelled = false;
    setStatus("loading");
    setLoadError(null);
    setHeaders(null);
    setLines([]);
    getProjectOverview(userId, projectId)
      .then((data) => {
        if (cancelled) return;
        setHeaders(data.projectHeaders ?? null);
        setLines(data.lines ?? []);
        setStatus("ready");
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(toLoadError(err));
        setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [userId, projectId, attempt, enabled]);

  const reload = useCallback(async () => {
    const { userId: u, projectId: p } = live.current;
    const data = await getProjectOverview(u, p);
    if (live.current.projectId !== p || live.current.userId !== u) return data;
    setHeaders(data.projectHeaders ?? null);
    setLines(data.lines ?? []);
    return data;
  }, []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { headers, lines, setLines, status, loadError, reload, retry };
}
