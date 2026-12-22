import { useCallback, useEffect, useRef, useState } from "react";

export const STILL_NO_SIGNAL = "Still no signal. Items stay on this phone.";
const CLEAR_MS = 6000;

// Wraps the provider's sendNow for a Send now button. After an attempt that sent nothing while the
// signal check still says offline or the server could not be reached (no answer, 5xx, gateway), `stillOffline` is true for about 6 s (or until a later attempt
// sends something). `busy` blocks a second tap while one attempt is in progress.
export default function useSendNowFeedback(sendNow) {
  const [stillOffline, setStillOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const alive = useRef(true);
  useEffect(() => {
    // Set again on every mount: React StrictMode (development) runs mount, cleanup, mount, and a flag
    // that only the cleanup touched would stay false and swallow the message.
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);
  const run = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    clearTimeout(timer.current);
    setStillOffline(false);
    let result = null;
    try {
      result = await sendNow();
    } finally {
      if (alive.current) {
        setBusy(false);
        if (result && !result.sent && (result.status === "offline" || result.retried)) {
          setStillOffline(true);
          timer.current = setTimeout(() => alive.current && setStillOffline(false), CLEAR_MS);
        }
      }
    }
  }, [sendNow, busy]);
  return { run, busy, stillOffline };
}
