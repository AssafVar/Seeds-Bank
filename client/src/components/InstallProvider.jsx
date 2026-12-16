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

// Captures the browser's install prompt and exposes { canInstall, install,
// isStandalone, isIos }. PR 6 has no UI for it; the install hint comes in PR 7.
function InstallProvider({ children }) {
  const deferred = useRef(null);
  const [canInstall, setCanInstall] = useState(false);
  const [isStandalone, setIsStandalone] = useState(detectStandalone);
  const isIos = useMemo(detectIos, []);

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

  const value = useMemo(() => ({ canInstall, install, isStandalone, isIos }), [canInstall, install, isStandalone, isIos]);
  return <InstallContext.Provider value={value}>{children}</InstallContext.Provider>;
}

export default InstallProvider;
