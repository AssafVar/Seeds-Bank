import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deleteFieldWorkLog, getFieldWorkLogs } from "../services/serverCalls";

const PAGE_SIZE = 20;
const EMPTY = { items: [], totalCount: 0, totalHours: 0, totalCost: 0, page: 1, totalPages: 1 };

// The work-log journal of a field (or, with includeSubFields, of the field and
// its direct sub-fields). status: "loading" | "ready" | "error".
//
// Delete is deferred: the row is hidden at once and an Undo is offered; the
// server call happens when the Undo window closes, when another delete starts,
// or when the journal unmounts. Undo never calls the server.
export default function useFieldJournal({ userId, projectId, fieldId, includeSubFields = false }) {
  const [data, setData] = useState(EMPTY);
  const [status, setStatus] = useState("loading");
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hiddenIds, setHiddenIds] = useState(() => new Set());
  const [undo, setUndo] = useState(null);
  const [notice, setNotice] = useState("");
  const token = useRef(0);
  const undoRef = useRef(null);
  undoRef.current = undo;
  const ids = useRef({ userId, projectId, fieldId });
  ids.current = { userId, projectId, fieldId };

  const commit = useCallback(async (log, owner) => {
    const { userId: u, projectId: p } = owner;
    const ok = await deleteFieldWorkLog(u, p, log.fieldId, log.id);
    if (ok) {
      setData((prev) => ({
        ...prev,
        items: prev.items.filter((l) => l.id !== log.id),
        totalCount: Math.max(0, prev.totalCount - 1),
        totalHours: prev.totalHours - log.hoursWorked,
        totalCost: prev.totalCost - log.cost,
      }));
    } else {
      setNotice("Could not delete that entry. It was kept.");
    }
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.delete(log.id);
      return next;
    });
  }, []);

  useEffect(() => {
    const mine = ++token.current;
    if (!userId) return undefined;
    setStatus("loading");
    setData(EMPTY);
    setHiddenIds(new Set());
    undoRef.current = null;
    setUndo(null);
    setMoreError(false);
    getFieldWorkLogs(userId, projectId, fieldId, { includeSubFields, page: 1, pageSize: PAGE_SIZE })
      .then((res) => {
        if (mine !== token.current) return;
        setData({
          items: res.items ?? [],
          totalCount: res.totalCount ?? 0,
          totalHours: res.totalHours ?? 0,
          totalCost: res.totalCost ?? 0,
          page: res.page ?? 1,
          totalPages: res.totalPages ?? 1,
        });
        setStatus("ready");
      })
      .catch(() => {
        if (mine === token.current) setStatus("error");
      });
    const owner = { userId, projectId };
    return () => {
      if (token.current === mine) token.current += 1;
      // Leaving the journal: a delete still waiting for its Undo window goes through now.
      if (undoRef.current) commit(undoRef.current, owner);
    };
  }, [userId, projectId, fieldId, includeSubFields, attempt, commit]);

  const loadMore = useCallback(async () => {
    const mine = token.current;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const { userId: u, projectId: p, fieldId: f } = ids.current;
      const res = await getFieldWorkLogs(u, p, f, { includeSubFields, page: data.page + 1, pageSize: PAGE_SIZE });
      if (mine !== token.current) return;
      setData((prev) => {
        const seen = new Set(prev.items.map((l) => l.id));
        return {
          ...prev,
          items: [...prev.items, ...(res.items ?? []).filter((l) => !seen.has(l.id))],
          page: res.page ?? prev.page + 1,
          totalPages: res.totalPages ?? prev.totalPages,
        };
      });
    } catch {
      if (mine === token.current) setMoreError(true);
    } finally {
      if (mine === token.current) setLoadingMore(false);
    }
  }, [includeSubFields, data.page]);

  // A saved entry goes to the top and the totals follow, without a refetch.
  const add = useCallback((log) => {
    setData((prev) => ({
      ...prev,
      items: [log, ...prev.items.filter((l) => l.id !== log.id)],
      totalCount: prev.totalCount + 1,
      totalHours: prev.totalHours + log.hoursWorked,
      totalCost: prev.totalCost + log.cost,
    }));
  }, []);

  const requestDelete = useCallback(
    (log) => {
      if (undoRef.current) commit(undoRef.current, ids.current);
      setHiddenIds((prev) => new Set(prev).add(log.id));
      // Keep the ref in step now, not on the next render, so two deletes in one
      // tick commit the first and keep the second pending.
      undoRef.current = log;
      setUndo(log);
    },
    [commit]
  );

  const undoDelete = useCallback(() => {
    const log = undoRef.current;
    if (!log) return;
    undoRef.current = null;
    setUndo(null);
    setHiddenIds((prev) => {
      const next = new Set(prev);
      next.delete(log.id);
      return next;
    });
  }, []);

  // The Undo window closed (timeout or dismissed): the delete goes ahead.
  const confirmDelete = useCallback(() => {
    const log = undoRef.current;
    if (!log) return;
    undoRef.current = null;
    setUndo(null);
    commit(log, ids.current);
  }, [commit]);

  const { items, hours, cost, count } = useMemo(() => {
    const visible = data.items.filter((l) => !hiddenIds.has(l.id));
    const hiddenItems = data.items.filter((l) => hiddenIds.has(l.id));
    return {
      items: visible,
      hours: data.totalHours - hiddenItems.reduce((n, l) => n + l.hoursWorked, 0),
      cost: data.totalCost - hiddenItems.reduce((n, l) => n + l.cost, 0),
      count: data.totalCount - hiddenItems.length,
    };
  }, [data, hiddenIds]);

  return {
    status,
    items,
    totalCount: count,
    totalHours: hours,
    totalCost: cost,
    hasMore: data.page < data.totalPages,
    loadingMore,
    moreError,
    loadMore,
    add,
    requestDelete,
    undoDelete,
    confirmDelete,
    undoLabel: undo ? { label: `Deleted the entry by ${undo.workerName}.` } : null,
    notice,
    clearNotice: () => setNotice(""),
    retry: () => setAttempt((n) => n + 1),
  };
}
