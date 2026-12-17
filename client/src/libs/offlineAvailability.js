import { isValidUserId, probeStorage } from "./offlineStorage";
import { openForUser } from "./offlineStore";

// Can this browser keep offline data for the signed-in user? Found out once per
// user per page load with a scratch write (never when the user is in the field).
// Snapshot: { status: "unknown" | "available" | "unavailable", reason?, dismissed }
//   reason: "unavailable" (private window, blocked), "full", "future".
// "unknown" means not checked yet or no valid user: nothing offline is promised.
// The "Got it" on the storage warning is remembered in memory, per user, for this visit
// only (nothing is written to browser storage for it).

const UNKNOWN = Object.freeze({ status: "unknown", dismissed: false });

export function createOfflineAvailability({ open = openForUser, probe = probeStorage } = {}) {
  const snapshots = new Map();
  const started = new Set();
  const listeners = new Set();
  const dismissedFor = new Set();

  const emit = () => listeners.forEach((l) => l());
  const set = (userId, next) => {
    snapshots.set(userId, { ...next, dismissed: dismissedFor.has(userId) });
    emit();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot(userId) {
      return snapshots.get(userId) ?? UNKNOWN;
    },
    // Runs the check once for a user. Safe to call on every render.
    async ensure(userId) {
      if (!isValidUserId(userId) || started.has(userId)) return;
      started.add(userId);
      const result = await probe(open, userId);
      if (result.available) {
        result.store.close();
        set(userId, { status: "available" });
      } else {
        set(userId, { status: "unavailable", reason: result.reason });
      }
    },
    // Per user: B still sees the warning after A dismissed it on the same phone.
    dismissWarning(userId) {
      if (!isValidUserId(userId)) return;
      dismissedFor.add(userId);
      const snap = snapshots.get(userId);
      if (snap) snapshots.set(userId, { ...snap, dismissed: true });
      emit();
    },
    // Test-only.
    reset() {
      snapshots.clear();
      started.clear();
      dismissedFor.clear();
      emit();
    },
  };
}

export const offlineAvailability = createOfflineAvailability();
