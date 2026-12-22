import { LOCKED_RECHECK_MS, createSyncLoop } from "./syncLoop";

// The loop is pure: a fake queue, fake timers, conditions we flip by hand.
function setup(overrides = {}) {
  const state = { can: true, now: 1_000_000, due: null, summary: { sent: 0, needsSignIn: false, aborted: false, skipped: null, attention: 0 } };
  const timers = [];
  let nextId = 1;
  const queue = {
    processOnce: jest.fn(async () => state.summary),
    resetBackoff: jest.fn(async () => {}),
    nextDueAt: jest.fn(async () => state.due),
  };
  const loop = createSyncLoop({
    queue,
    sender: "sender",
    canRun: () => state.can,
    now: () => state.now,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.push({ id, fn, ms, live: true });
      return id;
    },
    clearTimer: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.live = false;
    },
    ...overrides,
  });
  const liveTimers = () => timers.filter((t) => t.live);
  return { state, queue, loop, timers, liveTimers };
}

describe("syncLoop", () => {
  it("runs the queue with the sender when triggered", async () => {
    const { loop, queue } = setup();
    await loop.trigger();
    expect(queue.processOnce).toHaveBeenCalledWith("sender");
  });

  it.each([["offline, no token or sign-in needed"]])("never runs while conditions say no (%s)", async () => {
    const { loop, queue, state } = setup();
    state.can = false;
    await loop.trigger();
    await loop.sendNow();
    expect(queue.processOnce).not.toHaveBeenCalled();
  });

  it("send now forces an attempt while the connection looks down; a plain trigger does not", async () => {
    const { loop, queue, state } = setup({ canRun: ({ force } = {}) => state.can || force === true });
    state.can = false;
    await loop.trigger();
    expect(queue.processOnce).not.toHaveBeenCalled();
    await loop.sendNow();
    expect(queue.resetBackoff).toHaveBeenCalledTimes(1);
    expect(queue.processOnce).toHaveBeenCalledTimes(1);
  });

  it("send now during a retry delay sends at once (the delay is forgotten, not waited out)", async () => {
    const { loop, queue, state, liveTimers } = setup();
    state.due = state.now + 5 * 60_000;
    await loop.trigger();
    expect(liveTimers()).toHaveLength(1);
    await loop.sendNow();
    expect(queue.resetBackoff).toHaveBeenCalled();
    expect(queue.processOnce).toHaveBeenCalledTimes(2);
  });

  it("runs once at a time and does one more pass for a trigger that came during the run", async () => {
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const { loop, queue, state } = setup();
    queue.processOnce.mockImplementationOnce(async () => {
      await gate;
      return state.summary;
    });
    const first = loop.trigger();
    loop.trigger();
    loop.trigger();
    expect(queue.processOnce).toHaveBeenCalledTimes(1);
    release();
    await first;
    expect(queue.processOnce).toHaveBeenCalledTimes(2);
  });

  it("send now forgets waiting times first", async () => {
    const { loop, queue } = setup();
    const order = [];
    queue.resetBackoff.mockImplementation(async () => order.push("reset"));
    queue.processOnce.mockImplementation(async () => {
      order.push("process");
      return { sent: 0, needsSignIn: false, aborted: false, skipped: null };
    });
    await loop.sendNow();
    expect(order).toEqual(["reset", "process"]);
  });

  it("one timer wakes it at the earliest retry time", async () => {
    const { loop, state, liveTimers } = setup();
    state.due = state.now + 20_000;
    await loop.trigger();
    expect(liveTimers()).toHaveLength(1);
    expect(liveTimers()[0].ms).toBe(20_050);
    state.due = state.now + 5_000;
    await loop.trigger();
    expect(liveTimers()).toHaveLength(1); // the old timer was replaced
    expect(liveTimers()[0].ms).toBe(5_050);
  });

  it("the wake timer runs the queue again", async () => {
    const { loop, queue, state, liveTimers } = setup();
    state.due = state.now + 1000;
    await loop.trigger();
    liveTimers()[0].fn();
    await Promise.resolve();
    await Promise.resolve();
    expect(queue.processOnce.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("a 401 stops everything: no repeat pass, no timer (no retry storm)", async () => {
    const { loop, queue, state, liveTimers } = setup();
    state.summary = { ...state.summary, needsSignIn: true };
    state.due = state.now + 1000;
    const first = loop.trigger();
    loop.trigger(); // arrives during the run: normally one more pass
    await first;
    expect(queue.processOnce).toHaveBeenCalledTimes(1);
    expect(liveTimers()).toHaveLength(0);
  });

  it("when another tab holds the sender lock it checks again later", async () => {
    const { loop, state, liveTimers } = setup();
    state.summary = { ...state.summary, skipped: "locked" };
    await loop.trigger();
    expect(liveTimers()[0].ms).toBe(LOCKED_RECHECK_MS);
  });

  it("a store error ends the run quietly and reports it", async () => {
    const onError = jest.fn();
    const { loop, queue } = setup({ onError });
    queue.processOnce.mockRejectedValue(new Error("closed"));
    await expect(loop.trigger()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalled();
  });

  it("stop cancels the timer and ignores later triggers", async () => {
    const { loop, queue, state, liveTimers } = setup();
    state.due = state.now + 1000;
    await loop.trigger();
    loop.stop();
    expect(liveTimers()).toHaveLength(0);
    await loop.trigger();
    expect(queue.processOnce).toHaveBeenCalledTimes(1);
  });
});
