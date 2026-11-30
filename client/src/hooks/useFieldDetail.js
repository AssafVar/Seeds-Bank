import { useCallback, useEffect, useRef, useState } from "react";
import { getFieldDetail } from "../services/serverCalls";
import { toLoadError } from "./useProjectOverview";

// Loads one field with its direct sub-fields. status: "loading" | "ready" | "error".
// A response that arrives after the ids changed or a newer load started is dropped.
// The patch helpers keep the screen in step after an edit without a refetch.
export default function useFieldDetail({ userId, projectId, fieldId }) {
  const [state, setState] = useState({ status: "loading", detail: null, loadError: null });
  const [attempt, setAttempt] = useState(0);
  const token = useRef(0);

  useEffect(() => {
    const mine = ++token.current;
    if (!userId) return undefined;
    setState({ status: "loading", detail: null, loadError: null });
    getFieldDetail(userId, projectId, fieldId)
      .then((detail) => {
        if (mine === token.current) setState({ status: "ready", detail, loadError: null });
      })
      .catch((err) => {
        if (mine === token.current) setState({ status: "error", detail: null, loadError: toLoadError(err) });
      });
    return () => {
      if (token.current === mine) token.current += 1;
    };
  }, [userId, projectId, fieldId, attempt]);

  const patch = useCallback((fn) => {
    setState((prev) => (prev.detail ? { ...prev, detail: fn(prev.detail) } : prev));
  }, []);

  // A saved field: the field itself or one of its sub-fields.
  const replaceField = useCallback(
    (updated) =>
      patch((d) =>
        d.field.id === updated.id
          ? { ...d, field: updated }
          : { ...d, subFields: d.subFields.map((f) => (f.id === updated.id ? updated : f)) }
      ),
    [patch]
  );
  const addSubField = useCallback((created) => patch((d) => ({ ...d, subFields: [created, ...d.subFields] })), [patch]);
  const removeSubField = useCallback((id) => patch((d) => ({ ...d, subFields: d.subFields.filter((f) => f.id !== id) })), [patch]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { ...state, replaceField, addSubField, removeSubField, retry };
}
