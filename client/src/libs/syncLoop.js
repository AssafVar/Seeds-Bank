// The sync loop: decides WHEN the queue sends, nothing else. Pure logic with
// injected timers and conditions (no React, no network code, no storage code).
//
// It runs `queue.processOnce(sender)` when something wakes it (`trigger()`: a
// value was saved, signal came back, the app became visible, the login came
// back, a retry time arrived) and `sendNow()` (which also forgets waiting times).
// It never runs while `canRun()` says no (offline, no token, needs sign-in, user
// changed), never twice at once, and never in a hurry after a failure: the queue
// stores each item's next try time, and one timer wakes the loop at the earliest.

export const LOCKED_RECHECK_MS = 15000;
const MAX_REPEATS = 5;

export function createSyncLoop({
  queue,
  sender,
  canRun,
  onRunStart = () => {},
  onRunEnd = () => {},
  onError = () => {},
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let running = null;
  let again = false;
  let stopped = false;
  let timer = null;

  const clearWake = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  async function scheduleWake(delayOverride) {
    clearWake();
    if (stopped) return;
    let delay = delayOverride;
    if (delay === undefined) {
      let due = null;
      try {
        due = await queue.nextDueAt();
      } catch (e) {
        return; // store closed or another user: nothing to schedule
      }
      if (due === null || stopped) return;
      delay = Math.max(0, due - now()) + 50;
    }
    clearWake();
    timer = setTimer(() => {
      timer = null;
      trigger();
    }, delay);
  }

  async function runPasses() {
    let repeats = 0;
    let last = null;
    do {
      again = false;
      onRunStart();
      try {
        last = await queue.processOnce(sender);
      } catch (error) {
        // Store closed, user changed, storage blocked: not a sending failure.
        onError(error);
        return;
      }
      onRunEnd(last);
      if (last.needsSignIn || last.aborted || last.skipped) break;
      repeats += 1;
    } while (again && !stopped && canRun() && repeats < MAX_REPEATS);
    if (last?.skipped === "locked") await scheduleWake(LOCKED_RECHECK_MS);
    else if (!last?.needsSignIn && !last?.aborted) await scheduleWake();
  }

  // Wakes the loop. Safe to call as often as you like; resolves when the run it
  // started (or joined) is over, or at once when conditions say no.
  // `force` is for an explicit "Send now": the caller asks for an attempt even when the connection
  // looks down (the status can be stale: the server may be back and the next probe a minute away).
  function trigger(force = false) {
    if (stopped) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    if (!canRun({ force: force === true })) return Promise.resolve();
    running = runPasses().finally(() => {
      running = null;
    });
    return running;
  }

  // "Send now": waiting times are forgotten first.
  async function sendNow() {
    if (stopped) return;
    try {
      await queue.resetBackoff();
    } catch (error) {
      onError(error);
      return;
    }
    await trigger(true);
  }

  return {
    trigger,
    sendNow,
    isRunning: () => running !== null,
    stop() {
      stopped = true;
      clearWake();
    },
  };
}
