import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

// Digits only, so "1e3", "0x10", "-1", "12abc" and a path-like value never
// reach a lookup; the id is then matched against the rows already fetched.
const ID_PATTERN = /^[0-9]{1,9}$/;

// The edit panel's open state lives in the URL: ?edit=new adds, ?edit=<id>
// edits that row. The param is untrusted, so it is parsed as an integer and
// looked up in `rows`; a value that matches nothing is dropped once `ready`.
// The form state is reset whenever the target changes (not on every refresh).
export default function useEditPanel({ rows, ready, emptyForm, toForm }) {
  const [params, setParams] = useSearchParams();
  const raw = params.get("edit");
  const isNew = raw === "new";
  const id = raw !== null && ID_PATTERN.test(raw) ? Number(raw) : null;
  const editing = id !== null ? rows.find((row) => row.id === id) ?? null : null;
  const isOpen = isNew || editing !== null;
  const targetKey = isNew ? "new" : editing ? `id:${editing.id}` : null;

  const [form, setForm] = useState(emptyForm);
  const [formKey, setFormKey] = useState(null);
  if (formKey !== targetKey) {
    setFormKey(targetKey);
    if (targetKey !== null) setForm(isNew ? emptyForm : toForm(editing));
  }

  const setEdit = (value, replace) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === null) next.delete("edit");
        else next.set("edit", value);
        return next;
      },
      { replace }
    );

  useEffect(() => {
    if (ready && raw !== null && !isOpen) {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete("edit");
          return next;
        },
        { replace: true }
      );
    }
  }, [ready, raw, isOpen, setParams]);

  return {
    isOpen,
    isNew,
    editing,
    form,
    setForm,
    openNew: () => setEdit("new", false),
    openRow: (row) => setEdit(String(row.id), false),
    close: () => setEdit(null, true),
  };
}
