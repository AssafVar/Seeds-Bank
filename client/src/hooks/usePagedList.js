import { useCallback, useEffect, useRef, useState } from "react";

const STEP = 25;

// A server list for desktop pages or the phone's "Show more". `fetchPage(page,
// size)` resolves { items, total }. `paramsKey` names the filters: a change starts
// a refresh (old rows stay); a change of `identity` starts a full load. With
// `append`, rows pile up in steps of 25 and `reload` refetches everything that is
// loaded (up to 500 rows); otherwise `page` and `pageSize` pick the page.
// status: "loading" | "ready" | "error" (`error` is the raw failure).
export default function usePagedList({ fetchPage, identity, paramsKey, append, page = 1, pageSize = STEP }) {
  const [state, setState] = useState({ status: "loading", error: null, items: [], total: 0 });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const lenRef = useRef(0);
  lenRef.current = state.items.length;
  const first = useRef(true);
  const lastIdentity = useRef(identity);
  const lastTick = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    const isReload = lastTick.current !== tick;
    lastTick.current = tick;
    if (lastIdentity.current !== identity) {
      lastIdentity.current = identity;
      setState({ status: "loading", error: null, items: [], total: 0 });
    } else if (!first.current) {
      setRefreshing(true);
    }
    first.current = false;
    const size = append ? (isReload ? Math.min(500, Math.max(STEP, Math.ceil(lenRef.current / STEP) * STEP)) : STEP) : pageSize;
    fetchRef
      .current(append ? 1 : page, size)
      .then((res) => {
        if (mine !== seq.current) return;
        setState({ status: "ready", error: null, items: res.items ?? [], total: res.total ?? 0 });
        setMoreError(false);
      })
      .catch((err) => {
        if (mine !== seq.current) return;
        setState((s) => ({ ...s, status: "error", error: err }));
      })
      .finally(() => {
        if (mine === seq.current) {
          setRefreshing(false);
          setLoadingMore(false);
        }
      });
  }, [identity, paramsKey, append, page, pageSize, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const retry = useCallback(() => {
    setState((s) => ({ ...s, status: "loading", error: null }));
    setTick((n) => n + 1);
  }, []);
  const loadMore = useCallback(() => {
    const mine = ++seq.current;
    setLoadingMore(true);
    setMoreError(false);
    fetchRef
      .current(Math.floor(lenRef.current / STEP) + 1, STEP)
      .then((res) => {
        if (mine !== seq.current) return;
        setState((s) => ({ status: "ready", error: null, items: [...s.items, ...(res.items ?? [])], total: res.total ?? s.total }));
      })
      .catch(() => {
        if (mine === seq.current) setMoreError(true);
      })
      .finally(() => {
        if (mine === seq.current) setLoadingMore(false);
      });
  }, []);

  return { ...state, refreshing, loadingMore, moreError, reload, retry, loadMore };
}
