import { describeSeedError } from "../../libs/seeds";
import { undoSowing } from "../../services/serverCalls";

export const linesUrl = (projectId, sowing) => {
  const lineId = sowing?.populations?.[0]?.lineId;
  const base = `/app/projects/${encodeURIComponent(projectId)}/lines`;
  return lineId && (sowing.populations ?? []).length === 1 ? `${base}?line=${encodeURIComponent(lineId)}` : base;
};

// Undoes a sowing and says what happened:
// { ok, gone, message, severity, blocked, kind }. A 404 means it is already undone.
export async function runUndo(userId, projectId, sowingId) {
  try {
    await undoSowing(userId, projectId, sowingId);
    return { ok: true };
  } catch (err) {
    const e = describeSeedError(err);
    if (e.status === 404) return { ok: true, gone: true, message: "Nothing to undo. It was already removed.", severity: "success" };
    if (e.status === 409 && e.code === "undo_blocked") return { ok: false, blocked: true, kind: e.kind, message: e.message, severity: "error" };
    if (e.kind === "rate") return { ok: false, kind: "rate", message: "Too many requests. Wait a few seconds, then try again.", severity: "error" };
    if (e.kind === "forbidden") return { ok: false, kind: "forbidden", message: e.message, severity: "error" };
    return { ok: false, kind: "network", message: "Could not undo. Nothing was changed. Try again from the lot's sowing history.", severity: "error" };
  }
}
