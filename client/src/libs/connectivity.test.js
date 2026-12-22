import { PROBE_BACKOFF_MS, PROBE_TIMEOUT_MS, PROBE_URL, createConnectivity } from "./connectivity";

// Minimal fake clock and event targets.
function setup({ onLine = true, probe = () => Promise.resolve({ status: 200, text: async () => "Healthy" }) } = {}) {
  let t = 0;
  const timers = new Map();
  let nextId = 1;
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const fetchFn = jest.fn(probe);
  const c = createConnectivity({
    fetchFn,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, at: t + ms });
      return id;
    },
    clearTimer: (id) => timers.delete(id),
    nav: { onLine },
    win,
    doc,
    now: () => t,
  });
  const advance = async (ms) => {
    t += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= t) {
        timers.delete(id);
        timer.fn();
      }
    }
    await flush();
  };
  const pendingDelays = () => [...timers.values()].map((x) => x.at - t).sort((a, b) => a - b);
  return { c, fetchFn, win, doc, advance, pendingDelays };
}
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};
const healthy = () => Promise.resolve({ status: 200, text: async () => "Healthy" });

describe("connectivity", () => {
  it("starts offline when the browser says so, online otherwise (a hint)", () => {
    expect(setup({ onLine: false }).c.getSnapshot().status).toBe("offline");
    expect(setup().c.getSnapshot().status).toBe("online");
  });

  it("goes offline at once on the offline event and notifies subscribers", () => {
    const { c, win } = setup();
    c.start();
    const listener = jest.fn();
    c.subscribe(listener);
    win.dispatchEvent(new Event("offline"));
    expect(c.getSnapshot().status).toBe("offline");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("an online event is not believed until the probe passes", async () => {
    const { c, win, fetchFn } = setup({ onLine: false });
    c.start();
    win.dispatchEvent(new Event("online"));
    expect(fetchFn).toHaveBeenCalledWith(PROBE_URL, expect.objectContaining({ cache: "no-store" }));
    await flush();
    expect(c.getSnapshot().status).toBe("online");
  });

  it("a probe is online only for 200 and the exact body", async () => {
    const cases = [
      { status: 200, text: async () => "<html>Log in to Wi-Fi</html>" },
      { status: 503, text: async () => "Healthy" },
      // The dev proxy answers 500 for a dead backend: that is not "reachable".
      { status: 500, text: async () => "Healthy" },
      { status: 500, text: async () => "Proxy error: ECONNREFUSED" },
      { status: 302, text: async () => "" },
    ];
    for (const response of cases) {
      const { c } = setup({ probe: () => Promise.resolve(response) });
      expect(await c.recheck()).toBe("offline");
    }
    const { c } = setup({ probe: () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(await c.recheck()).toBe("offline");
    expect(await setup({ probe: healthy }).c.recheck()).toBe("online");
  });

  it("shows checking while the probe runs", async () => {
    let resolve;
    const { c } = setup({ probe: () => new Promise((r) => { resolve = r; }) });
    const done = c.recheck();
    expect(c.getSnapshot().status).toBe("checking");
    resolve({ status: 200, text: async () => "Healthy" });
    expect(await done).toBe("online");
  });

  it("a probe has a 4 second timeout that aborts the request", async () => {
    let signal;
    const { c, advance } = setup({
      probe: (url, opts) => {
        signal = opts.signal;
        return new Promise((_, reject) => opts.signal.addEventListener("abort", () => reject(new Error("aborted"))));
      },
    });
    const done = c.recheck();
    await advance(PROBE_TIMEOUT_MS);
    expect(signal.aborted).toBe(true);
    expect(await done).toBe("offline");
  });

  it("re-probes while offline at 5, 15, 30, then every 60 seconds", async () => {
    const { c, fetchFn, advance, pendingDelays } = setup({ probe: () => Promise.reject(new Error("down")) });
    await c.recheck();
    for (const delay of [...PROBE_BACKOFF_MS, 60000]) {
      expect(pendingDelays()).toEqual([delay]);
      const before = fetchFn.mock.calls.length;
      await advance(delay);
      expect(fetchFn.mock.calls.length).toBe(before + 1);
    }
  });

  it("recovers on a later probe and stops probing", async () => {
    let up = false;
    const { c, advance, pendingDelays } = setup({ probe: () => (up ? healthy() : Promise.reject(new Error("down"))) });
    await c.recheck();
    up = true;
    await advance(5000);
    expect(c.getSnapshot().status).toBe("online");
    expect(pendingDelays()).toEqual([]);
  });

  it("a successful response is passive proof of being online", () => {
    const { c } = setup({ onLine: false });
    c.reportSuccess();
    expect(c.getSnapshot().status).toBe("online");
  });

  it("a network error report starts a probe; other reports do not", async () => {
    const { c, fetchFn } = setup({ probe: () => Promise.reject(new Error("down")) });
    c.report("something-else");
    expect(fetchFn).not.toHaveBeenCalled();
    c.report("network");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await flush();
    expect(c.getSnapshot().status).toBe("offline");
  });

  it("coming back to the tab re-probes only when not online", async () => {
    const { c, doc, fetchFn } = setup({ probe: () => Promise.reject(new Error("down")) });
    c.start();
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(fetchFn).not.toHaveBeenCalled();
    await c.recheck();
    fetchFn.mockClear();
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("shares one probe between concurrent callers", async () => {
    const { c, fetchFn } = setup();
    await Promise.all([c.recheck(), c.recheck()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("stop removes the listeners", () => {
    const { c, win } = setup();
    c.start();
    c.stop();
    win.dispatchEvent(new Event("offline"));
    expect(c.getSnapshot().status).toBe("online");
  });
});
