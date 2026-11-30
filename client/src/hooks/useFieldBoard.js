import { useCallback, useEffect, useRef, useState } from "react";
import { getFieldBoard, getRecentWorkLogs } from "../services/serverCalls";

// Loads the season board and the latest work together, for every project
// (projectId unset) or one. A response that arrives after the inputs changed
// or a newer load started is dropped. `enabled: false` skips loading.
export default function useFieldBoard({ userId, projectId, page = 1, pageSize = 20, logLimit = 8, enabled = true }) {
  const [state, setState] = useState({ status: "loading", board: null, logs: [], error: null });
  const [reloadKey, setReloadKey] = useState(0);
  const token = useRef(0);

  useEffect(() => {
    const mine = ++token.current;
    if (!userId || !enabled) return undefined;
    setState((prev) => ({ ...prev, status: "loading", error: null }));
    Promise.all([getFieldBoard(userId, { projectId, page, pageSize }), getRecentWorkLogs(userId, { projectId, limit: logLimit })])
      .then(([board, logs]) => {
        if (mine === token.current) setState({ status: "ready", board, logs: Array.isArray(logs) ? logs : [], error: null });
      })
      .catch((error) => {
        if (mine === token.current) setState({ status: "error", board: null, logs: [], error });
      });
    return () => {
      if (token.current === mine) token.current += 1;
    };
  }, [userId, projectId, page, pageSize, logLimit, enabled, reloadKey]);

  const retry = useCallback(() => setReloadKey((k) => k + 1), []);
  return { ...state, retry };
}
