import { act } from "@testing-library/react";
import { connectivity } from "../libs/connectivity";

// Drives the real connectivity singleton from a test. The hook starts it on
// mount, so call these after render.
export function goOffline() {
  act(() => {
    window.dispatchEvent(new Event("offline"));
  });
}

export function goOnline() {
  act(() => {
    connectivity.reportSuccess();
  });
}

// Call in afterEach: stops the re-probe timer and leaves the singleton online.
export function resetConnectivity() {
  connectivity.stop();
  act(() => {
    connectivity.reportSuccess();
  });
}
