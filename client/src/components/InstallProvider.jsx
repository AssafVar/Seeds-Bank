import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import InstallContext from "../contexts/InstallContext";

function detectStandalone() {
  try {
    return Boolean(window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true);
  } catch (e) {
    return false;
  }
}

// iPhone, iPod, and iPad (which reports itself as a Mac with a touch screen).
function detectIos() {
  const nav = window.navigator;
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1);
}

// "Not now" on the Home install card hides it for 30 days on this device. Only the time of the tap is
// kept (no account, no personal data); a value that is not a recent past time does not hide anything.
export const HINT_KEY = "installHintHiddenAt";
export const HINT_HIDE_MS = 30 * 24 * 60 * 60 * 1000;

function readHintHidden(now = Date.now()) {
  try {
    const at = Number(localStorage.getItem(HINT_KEY));
    return Number.isFinite(at) && at > 0 && at <= now && now - at < HINT_HIDE_MS;
  } catch (e) {
    return false;
  }
}

// Captures the browser's install prompt and exposes { canInstall, install,
// isStandalone, isIos, hintHidden, hideHint }. The install hint (Home card and the "Use offline"
// section) is built on it.
function InstallProvider({ children }) {
  const deferred = useRef(null);
  const [canInstall, setCanInstall] = useState(false);
  const [isStandalone, setIsStandalone] = useState(detectStandalone);
  const isIos = useMemo(detectIos, []);
  const [hintHidden, setHintHidden] = useState(readHintHidden);

  useEffect(() => {
    const onPrompt = (event) => {
      event.preventDefault();
      deferred.current = event;
      setCanInstall(true);
    };
    const onInstalled = () => {
      deferred.current = null;
      setCanInstall(false);
      setIsStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  // Resolves "accepted" | "dismissed" | "unavailable".
  const install = useCallback(async () => {
    const event = deferred.current;
    if (!event) return "unavailable";
    deferred.current = null;
    setCanInstall(false);
    await event.prompt();
    const choice = await event.userChoice;
    return choice?.outcome ?? "dismissed";
  }, []);

  const hideHint = useCallback(() => {
    try {
      localStorage.setItem(HINT_KEY, String(Date.now()));
    } catch (e) {
      // not kept: it hides for this visit only
    }
    setHintHidden(true);
  }, []);

  const value = useMemo(() => ({ canInstall, install, isStandalone, isIos, hintHidden, hideHint }), [canInstall, install, isStandalone, isIos, hintHidden, hideHint]);
  return <InstallContext.Provider value={value}>{children}</InstallContext.Provider>;
}

export default InstallProvider;
