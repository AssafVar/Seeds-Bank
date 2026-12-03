import { useCallback, useEffect, useRef, useState } from "react";
import { getPopulationRanking } from "../services/serverCalls";
import { describeLoadError } from "../libs/selection";

// Loads a population's ranking one page at a time and keeps it editable
// locally, so a saved decision updates the card and the counts without a new
// request. status: "loading" | "ready" | "error". `refreshing` is true while a
// page or filter change is in flight (the old list stays on screen).
// `reload` goes back to page 1; `goToPage` replaces the list; `loadMore` appends.
export default function useRanking({ userId, projectId, populationId, list, decision, sort, pageSize }) {
  const [state, setState] = useState({ status: "loading", error: null, ranking: null, items: [], total: 0, page: 1 });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tick, setTick] = useState(0);
  const [moreError, setMoreError] = useState(false);
  const seq = useRef(0);
  const first = useRef(true);
  const key = `${userId}|${projectId}|${populationId}`;
  const lastKey = useRef(key);

  const fetchPage = useCallback(
    async (page, append) => {
      const mine = ++seq.current;
      try {
        const data = await getPopulationRanking(userId, projectId, populationId, { page, pageSize, list, decision, sort });
        if (mine !== seq.current) return;
        const { items: paged, ...ranking } = data;
        setState((s) => ({
          status: "ready",
          error: null,
          ranking,
          items: append ? [...s.items, ...(paged?.items ?? [])] : paged?.items ?? [],
          total: paged?.totalCount ?? 0,
          page: paged?.page ?? page,
        }));
        setMoreError(false);
      } catch (err) {
        if (mine !== seq.current) return;
        if (append) setMoreError(true);
        else setState((s) => ({ ...s, status: "error", error: describeLoadError(err) }));
      } finally {
        if (mine === seq.current) {
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [userId, projectId, populationId, pageSize, list, decision, sort]
  );

  useEffect(() => {
    if (lastKey.current !== key) {
      lastKey.current = key;
      setState({ status: "loading", error: null, ranking: null, items: [], total: 0, page: 1 });
    } else if (!first.current) {
      setRefreshing(true);
    }
    first.current = false;
    fetchPage(1, false);
  }, [fetchPage, tick, key]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const retry = useCallback(() => {
    setState((s) => ({ ...s, status: "loading", error: null }));
    fetchPage(1, false);
  }, [fetchPage]);
  const goToPage = useCallback(
    (page) => {
      setRefreshing(true);
      fetchPage(page, false);
    },
    [fetchPage]
  );
  const loadMore = useCallback(() => {
    setLoadingMore(true);
    setMoreError(false);
    fetchPage(state.page + 1, true);
  }, [fetchPage, state.page]);

  // Local edits: one item, the counts, the whole item list.
  const patchItem = useCallback((plantId, fn) => {
    setState((s) => ({ ...s, items: s.items.map((i) => (i.plantId === plantId ? fn(i) : i)) }));
  }, []);
  const patchCounts = useCallback((fn) => {
    setState((s) => (s.ranking ? { ...s, ranking: { ...s.ranking, decisionCounts: fn(s.ranking.decisionCounts) } } : s));
  }, []);

  return { ...state, refreshing, loadingMore, moreError, reload, retry, goToPage, loadMore, patchItem, patchCounts };
}
