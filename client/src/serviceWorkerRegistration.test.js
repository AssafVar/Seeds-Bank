import { TAKEOVER_TIMEOUT_MS, UPDATE_CHECK_MS, canRegister, createServiceWorkerUpdates } from "./serviceWorkerRegistration";

describe("canRegister", () => {
  const nav = { serviceWorker: {} };
  const https = { protocol: "https:", hostname: "seeds.example" };
  it("registers only in production, on https or localhost, where workers exist", () => {
    expect(canRegister({ env: "production", nav, loc: https })).toBe(true);
    expect(canRegister({ env: "production", nav, loc: { protocol: "http:", hostname: "localhost" } })).toBe(true);
    expect(canRegister({ env: "development", nav, loc: https })).toBe(false);
    expect(canRegister({ env: "test", nav, loc: https })).toBe(false);
    expect(canRegister({ env: "production", nav, loc: { protocol: "http:", hostname: "seeds.example" } })).toBe(false);
    expect(canRegister({ env: "production", nav: {}, loc: https })).toBe(false);
    expect(canRegister({ env: "production", nav: undefined, loc: https })).toBe(false);
  });
});

function setup({ controller = {}, waiting = null } = {}) {
  const swListeners = {};
  const nav = {
    serviceWorker: {
      controller,
      addEventListener: (type, fn) => {
        swListeners[type] = fn;
      },
    },
  };
  const docListeners = {};
  const doc = {
    visibilityState: "visible",
    addEventListener: (type, fn) => {
      docListeners[type] = fn;
    },
  };
  const regListeners = {};
  const reg = {
    waiting,
    installing: null,
    update: jest.fn().mockResolvedValue(),
    addEventListener: (type, fn) => {
      regListeners[type] = fn;
    },
  };
  const timers = [];
  const repeats = [];
  const reload = jest.fn();
  const updates = createServiceWorkerUpdates({
    nav,
    doc,
    reload,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    setRepeat: (fn, ms) => repeats.push({ fn, ms }),
  });
  return { updates, reg, swListeners, docListeners, regListeners, timers, repeats, reload };
}
const worker = () => {
  const w = { state: "installing", postMessage: jest.fn(), listeners: {}, addEventListener: (t, f) => { w.listeners[t] = f; } };
  return w;
};

describe("service worker updates", () => {
  it("starts idle and checks for an update at start, on focus, and hourly", () => {
    const { updates, reg, docListeners, repeats } = setup();
    updates.watch(reg);
    expect(updates.getSnapshot().status).toBe("idle");
    expect(reg.update).toHaveBeenCalledTimes(1);
    docListeners.visibilitychange();
    expect(reg.update).toHaveBeenCalledTimes(2);
    expect(repeats[0].ms).toBe(UPDATE_CHECK_MS);
    repeats[0].fn();
    expect(reg.update).toHaveBeenCalledTimes(3);
  });

  it("a worker already waiting at start shows the update", () => {
    const { updates, reg } = setup({ waiting: worker() });
    updates.watch(reg);
    expect(updates.getSnapshot().status).toBe("waiting");
  });

  it("a first install (no controller) is not an update", () => {
    const { updates, reg } = setup({ controller: null, waiting: worker() });
    updates.watch(reg);
    expect(updates.getSnapshot().status).toBe("idle");
  });

  it("a newly installed worker becomes waiting", () => {
    const { updates, reg, regListeners } = setup();
    updates.watch(reg);
    const w = worker();
    reg.installing = w;
    reg.waiting = w;
    regListeners.updatefound();
    w.state = "installed";
    w.listeners.statechange();
    expect(updates.getSnapshot().status).toBe("waiting");
  });

  it("Later hides it for this page load only", () => {
    const { updates, reg } = setup({ waiting: worker() });
    updates.watch(reg);
    updates.dismiss();
    expect(updates.getSnapshot()).toMatchObject({ status: "waiting", dismissed: true });
  });

  it("Reload posts the one fixed message, then reloads once on takeover", () => {
    const w = worker();
    const { updates, reg, swListeners, reload } = setup({ waiting: w });
    updates.watch(reg);
    updates.apply();
    updates.apply();
    expect(w.postMessage).toHaveBeenCalledTimes(1);
    expect(w.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(updates.getSnapshot().status).toBe("applying");
    expect(reload).not.toHaveBeenCalled();
    swListeners.controllerchange();
    swListeners.controllerchange();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("says it could not update when nothing takes over within 5 seconds", () => {
    const { updates, reg, timers } = setup({ waiting: worker() });
    updates.watch(reg);
    updates.apply();
    expect(timers[0].ms).toBe(TAKEOVER_TIMEOUT_MS);
    timers[0].fn();
    expect(updates.getSnapshot().status).toBe("stuck");
  });

  it("does not report stuck after a successful takeover", () => {
    const { updates, reg, timers, swListeners } = setup({ waiting: worker() });
    updates.watch(reg);
    updates.apply();
    swListeners.controllerchange();
    timers[0].fn();
    expect(updates.getSnapshot().status).toBe("applying");
  });

  it("apply does nothing when no worker is waiting", () => {
    const { updates } = setup();
    updates.apply();
    expect(updates.getSnapshot().status).toBe("idle");
  });
});
