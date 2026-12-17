import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import Box from "@mui/material/Box";
import useConnectivity from "../../hooks/useConnectivity";
import { getRouteMode } from "../../offline/routeModes";
import { hiddenSx } from "../../styles/offlineStyle";
import Toast, { useToast } from "../common/Toast";

// Mounted once in the signed-in shell and once in the public layout. It owns
// the one polite live region (connection changes only) and the one Toast the
// "needs signal" pieces use, so nothing is announced twice.
//   announce(text)                 say something through the live region
//   notify(text, severity, ms)     show a Toast
const OfflineUiContext = createContext({ announce: () => {}, notify: () => {} });
export const useOfflineUi = () => useContext(OfflineUiContext);

// A drop shorter than this is silent: signal flickers in the field.
export const ANNOUNCE_DELAY_MS = 3000;
export const OFFLINE_MESSAGE = "You are offline.";
export const OFFLINE_PREPARED_MESSAGE = "You are offline. Scoring still works on prepared projects.";
export const BACK_ONLINE_MESSAGE = "Back online.";

export default function OfflineUiProvider({ children }) {
  const { status } = useConnectivity();
  const { pathname } = useLocation();
  const [message, setMessage] = useState({ text: "", n: 0 });
  const { toast, showToast, closeToast } = useToast();

  const announce = useCallback((text) => setMessage((m) => ({ text, n: m.n + 1 })), []);
  const notify = useCallback((text, severity = "info", duration = null) => showToast(text, severity, null, duration), [showToast]);

  // "checking" is not offline: it is a probe in progress after a suspicion.
  const effective = status === "offline" ? "offline" : "online";
  // What the person last heard. Starts at the state on load: no announcement on first load.
  const heard = useRef(effective);
  const modeRef = useRef("network");
  modeRef.current = getRouteMode(pathname).mode;

  useEffect(() => {
    if (effective === heard.current) return undefined;
    const timer = setTimeout(() => {
      heard.current = effective;
      if (effective === "offline") announce(modeRef.current === "offline" ? OFFLINE_PREPARED_MESSAGE : OFFLINE_MESSAGE);
      else announce(BACK_ONLINE_MESSAGE);
    }, ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [effective, announce]);

  const value = useMemo(() => ({ announce, notify }), [announce, notify]);

  return (
    <OfflineUiContext.Provider value={value}>
      {children}
      <Box role="status" aria-live="polite" aria-atomic="true" data-testid="connection-live-region" sx={hiddenSx}>
        <span key={message.n}>{message.text}</span>
      </Box>
      <Toast toast={toast} onClose={closeToast} />
    </OfflineUiContext.Provider>
  );
}
