// A controllable window.matchMedia for tests. Evaluates min-width / max-width
// (and prefers-color-scheme) queries against a fake viewport and fires change
// events when setViewport / setPrefersDark change the answer.
import { act } from "@testing-library/react";

const state = { width: 1280, dark: false };
const listeners = new Set();

function evaluate(query) {
  const clauses = query.split(/\s+and\s+/i).map((c) => c.trim());
  return clauses.every((clause) => {
    let m = clause.match(/^\(\s*min-width:\s*([\d.]+)px\s*\)$/);
    if (m) return state.width >= parseFloat(m[1]);
    m = clause.match(/^\(\s*max-width:\s*([\d.]+)px\s*\)$/);
    if (m) return state.width <= parseFloat(m[1]);
    if (/prefers-color-scheme:\s*dark/.test(clause)) return state.dark;
    if (/prefers-color-scheme:\s*light/.test(clause)) return !state.dark;
    if (/^(screen|all)$/.test(clause)) return true;
    return false;
  });
}

function createMediaQueryList(query) {
  const own = new Set();
  const mql = {
    media: query,
    onchange: null,
    get matches() {
      return evaluate(query);
    },
    addEventListener: (type, fn) => {
      if (type === "change") own.add(fn);
    },
    removeEventListener: (type, fn) => {
      if (type === "change") own.delete(fn);
    },
    addListener: (fn) => own.add(fn),
    removeListener: (fn) => own.delete(fn),
    dispatchEvent: () => true,
    _last: evaluate(query),
    _fire() {
      const now = evaluate(query);
      if (now === this._last) return;
      this._last = now;
      own.forEach((fn) => fn({ matches: now, media: query }));
    },
  };
  listeners.add(mql);
  return mql;
}

export function installMatchMedia() {
  // A plain function, not jest.fn: CRA resets mock implementations between tests.
  window.matchMedia = (query) => createMediaQueryList(query);
}

function fireAll() {
  act(() => {
    listeners.forEach((mql) => mql._fire());
  });
}

export function setViewport(width) {
  state.width = width;
  window.innerWidth = width;
  fireAll();
}

export function setPrefersDark(dark) {
  state.dark = dark;
  fireAll();
}

export function resetMatchMedia() {
  state.width = 1280;
  state.dark = false;
  window.innerWidth = 1280;
  listeners.clear();
}
