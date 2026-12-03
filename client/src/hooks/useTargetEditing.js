import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setTraitTarget, updateTrait } from "../services/serverCalls";
import { buildTargetBody, directionChanged, draftFromTrait, hasErrors, isDirty, savedMessage, targetErrorInfo, validateDraft } from "../libs/targets";
import { traitToUpdateBody } from "../libs/traits";

const IDLE = { saving: false, touched: false, error: "", fields: {}, failures: 0 };

// Local drafts and saving for the project's selection targets. A draft only
// exists for a trait the user has touched; saving is explicit (one PUT per
// trait, direction first when it changed). Both views share it.
export default function useTargetEditing({ userId, projectId, traits, setTraits, reload, showToast, announce }) {
  const [drafts, setDrafts] = useState({});
  const [rows, setRows] = useState({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  const rowOf = useCallback((id) => rows[id] ?? IDLE, [rows]);
  const patchRow = (id, patch) => setRows((r) => ({ ...r, [id]: { ...IDLE, ...r[id], ...patch } }));
  const dropRow = (id) => {
    setRows((r) => {
      const { [id]: gone, ...rest } = r;
      return rest;
    });
    setDrafts((d) => {
      const { [id]: gone, ...rest } = d;
      return rest;
    });
  };

  const draftFor = useCallback((trait) => drafts[trait.id] ?? draftFromTrait(trait), [drafts]);

  const change = (trait, patch) => {
    const next = { ...(draftsRef.current[trait.id] ?? draftFromTrait(trait)), ...patch };
    if (patch.desiredOptionId === "") next.cutNotWanted = false;
    if (patch.weight !== undefined) announce?.(`${trait.name}: ${patch.weight} of 5`);
    setDrafts((d) => ({ ...d, [trait.id]: next }));
    setRows((r) => (r[trait.id]?.error || Object.keys(r[trait.id]?.fields ?? {}).length ? { ...r, [trait.id]: { ...r[trait.id], error: "", fields: {} } } : r));
  };
  const touch = (trait) => patchRow(trait.id, { touched: true });
  const cancel = (trait) => dropRow(trait.id);

  const replace = (saved) => setTraits((list) => list.map((t) => (t.id === saved.id ? saved : t)));

  const dirtyTraits = useMemo(() => traits.filter((t) => !t.archived && drafts[t.id] && isDirty(t, drafts[t.id])), [traits, drafts]);

  const discardAll = () => {
    setDrafts({});
    setRows({});
  };

  // Keep what a refresh or a close would lose in view.
  const hasDirty = dirtyTraits.length > 0;
  useEffect(() => {
    if (!hasDirty) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasDirty]);

  // Direction first (when it changed), then the target. Throws { cause,
  // directionSaved } when the target step fails after the direction was saved.
  const persist = async (trait, draft) => {
    let current = trait;
    if (directionChanged(trait, draft)) {
      current = await updateTrait(userId, projectId, trait.id, traitToUpdateBody(trait, { direction: draft.direction }));
      replace(current);
    }
    try {
      const saved = await setTraitTarget(userId, projectId, trait.id, buildTargetBody(current, draft));
      replace(saved);
      return saved;
    } catch (cause) {
      if (current !== trait) throw Object.assign(new Error("target failed"), { cause, directionSaved: true });
      throw cause;
    }
  };

  const undo = async (before, saved) => {
    try {
      const restored = await persist(saved, draftFromTrait(before));
      showToast(`Target for “${restored.name}” restored.`);
      announce?.(`Target for ${restored.name} restored.`);
    } catch (err) {
      const info = targetErrorInfo(err.directionSaved ? err.cause : err, { directionSaved: Boolean(err.directionSaved) });
      showToast(info.message, "error");
      if (info.refresh) reload();
    }
  };

  // Returns true when saved. `quiet` skips the toast (grid saves summarise).
  const save = async (trait, { quiet = false } = {}) => {
    const draft = draftsRef.current[trait.id];
    if (!draft || !isDirty(trait, draft)) return false;
    if (hasErrors(validateDraft(trait, draft))) {
      patchRow(trait.id, { touched: true, failures: (rows[trait.id]?.failures ?? 0) + 1 });
      return false;
    }
    patchRow(trait.id, { saving: true, error: "", fields: {} });
    try {
      const saved = await persist(trait, draft);
      dropRow(trait.id);
      if (!quiet) {
        showToast(savedMessage(saved), "success", { label: "Undo", onClick: () => undo(trait, saved) });
        announce?.(`Target for ${saved.name} saved.`);
      }
      return true;
    } catch (err) {
      const directionSaved = Boolean(err.directionSaved);
      const info = targetErrorInfo(directionSaved ? err.cause : err, { directionSaved });
      if (info.gone) {
        showToast(info.message, "error");
        dropRow(trait.id);
        reload();
        return false;
      }
      if (info.refresh) {
        showToast(info.message, "error");
        reload();
      }
      patchRow(trait.id, { saving: false, error: info.message, fields: info.fields, failures: (rows[trait.id]?.failures ?? 0) + 1 });
      return false;
    }
  };

  // The grid's Save changes: one after another; the rest stay dirty on failure.
  const saveAll = async () => {
    const list = dirtyTraits;
    let ok = 0;
    let invalid = 0;
    for (const trait of list) {
      if (await save(trait, { quiet: true })) ok += 1;
      else invalid += 1;
    }
    if (invalid === 0) {
      showToast(`${ok} ${ok === 1 ? "target" : "targets"} saved.`);
    } else if (ok > 0) {
      showToast(`${ok} saved, ${invalid} need attention.`, "warning");
    } else {
      showToast(`${invalid} ${invalid === 1 ? "change needs" : "changes need"} attention.`, "error");
    }
  };

  return { draftFor, change, touch, cancel, discardAll, save, saveAll, rowOf, dirtyTraits, drafts };
}
