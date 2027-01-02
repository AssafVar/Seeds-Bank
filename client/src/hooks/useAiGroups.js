import { useCallback, useEffect, useRef, useState } from "react";
import { getPopulationGroups } from "../services/serverCalls";

// The groups of a population for the chosen traits (null: the server's default ones).
//   phase    "loading" until the first answer, then "ready", or "error" when the newest read failed
//   data     the last good answer; it stays while a new one is on its way (refreshing) or failed
//   error    "traits" (a chosen trait cannot be used any more), "gone", "rate" or "failed"
// Nothing is kept in browser storage.
const errorKind = (err, askedTraits) => {
  const status = err?.response?.status;
  const code = err?.response?.data?.code;
  if (askedTraits && (status === 400 || (status === 404 && code))) return "traits";
  if (status === 403 || status === 404) return "gone";
  return status === 429 ? "rate" : "failed";
};

export default function useAiGroups({ userId, projectId, populationId, traitIds }) {
  const population = `${userId}|${projectId}|${populationId}`;
  const traitsKey = traitIds ? traitIds.join(",") : "";
  const [state, setState] = useState({ population, phase: "loading", data: null, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    setRefreshing(true);
    getPopulationGroups(userId, projectId, populationId, traitsKey ? traitsKey.split(",") : null)
      .then((data) => {
        if (mine === seq.current) setState({ population, phase: "ready", data, error: null });
      })
      .catch((err) => {
        if (mine === seq.current) setState((s) => ({ population, phase: "error", data: s.population === population ? s.data : null, error: errorKind(err, Boolean(traitsKey)) }));
      })
      .finally(() => {
        if (mine === seq.current) setRefreshing(false);
      });
    return () => {
      seq.current += 1; // an answer for other traits, or after leaving, is dropped
    };
  }, [userId, projectId, populationId, population, traitsKey, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const current = state.population === population ? state : { phase: "loading", data: null, error: null };
  return { phase: current.phase, data: current.data, error: current.error, refreshing, reload };
}
