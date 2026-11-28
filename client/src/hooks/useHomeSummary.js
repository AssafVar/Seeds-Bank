import { useCallback, useEffect, useRef, useState } from "react";
import { getHomeSummary } from "../services/serverCalls";

// Loads the cross-project home summary for one user. A response that arrives
// after the user changed or a newer load started is dropped.
export default function useHomeSummary(userId) {
  const [state, setState] = useState({ status: "loading", data: null, error: null });
  const [reloadKey, setReloadKey] = useState(0);
  const token = useRef(0);

  useEffect(() => {
    const mine = ++token.current;
    if (!userId) return undefined;
    setState((prev) => ({ status: "loading", data: prev.data, error: null }));
    getHomeSummary(userId)
      .then((data) => {
        if (mine === token.current) setState({ status: "ready", data, error: null });
      })
      .catch((error) => {
        if (mine === token.current) setState({ status: "error", data: null, error });
      });
    return () => {
      // Invalidate this load when the effect re-runs or the page unmounts.
      if (token.current === mine) token.current += 1;
    };
  }, [userId, reloadKey]);

  const retry = useCallback(() => setReloadKey((k) => k + 1), []);
  return { ...state, retry };
}
