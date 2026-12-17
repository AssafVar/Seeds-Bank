import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import useConnectivity from "../../hooks/useConnectivity";
import { getRouteMode } from "../../offline/routeModes";
import NeedsSignalPage from "./NeedsSignalPage";
import { useOfflineUi } from "./OfflineUiProvider";

export const BACK_ONLINE_TOAST = "Back online";
// A page that has just opened and has not been touched, when signal drops in
// this window, is treated as a page that failed to load (not a page being used).
export const FRESH_PAGE_MS = 15000;

// Wraps the page outlet. With no signal on arrival at a page that needs the
// network, it shows "Needs signal" (or "Not ready for offline") instead of the
// page, so the page never mounts and fires failing calls. A page that is
// already open and in use when signal drops stays mounted with its drafts: only
// the chip, the buttons and the live region react. When signal returns the
// page loads by itself and a short "Back online" Toast says so.
//   scope "app"     gates every route not marked static or offline
//   scope "public"  gates only the public pages known to need the network
export default function OfflineGate({ children, scope = "app" }) {
  const { status } = useConnectivity();
  const { pathname } = useLocation();
  const { notify } = useOfflineUi();
  const info = getRouteMode(pathname);
  const offline = status === "offline";

  // `blocked`: this page was reached with no signal (or failed before use).
  const [entry, setEntry] = useState({ path: pathname, blocked: offline });
  const enteredAt = useRef(Date.now());
  const touched = useRef(false);

  let current = entry;
  if (entry.path !== pathname) {
    current = { path: pathname, blocked: offline };
    setEntry(current);
  } else if (!offline && entry.blocked) {
    current = { path: pathname, blocked: false };
    setEntry(current);
  }

  useEffect(() => {
    enteredAt.current = Date.now();
    touched.current = false;
  }, [pathname]);

  // Signal dropped on a page nobody has touched yet: it never finished loading.
  useEffect(() => {
    if (offline && !current.blocked && !touched.current && Date.now() - enteredAt.current < FRESH_PAGE_MS) {
      setEntry({ path: pathname, blocked: true });
    }
  }, [offline, current.blocked, pathname]);

  const gatesHere = info.mode === "network" && (scope === "app" || info.explicit);
  const showGate = gatesHere && offline && current.blocked;

  // "Back online" once, only when the gate was showing.
  const wasShowing = useRef(false);
  useEffect(() => {
    if (showGate) {
      wasShowing.current = true;
    } else if (wasShowing.current && !offline) {
      wasShowing.current = false;
      notify(BACK_ONLINE_TOAST, "info", 3000);
    }
  }, [showGate, offline, notify]);

  // The gate heading had focus and is gone: put focus on the page area, so
  // keyboard and screen reader users are not left on <body>.
  const hadFocusHeading = useRef(false);
  useEffect(() => {
    if (showGate) {
      hadFocusHeading.current = true;
    } else if (hadFocusHeading.current) {
      hadFocusHeading.current = false;
      const active = document.activeElement;
      if (!active || active === document.body) {
        const target = document.querySelector("main h1, main [role='main'] h1") ?? document.getElementById("main");
        if (target) {
          if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
          target.focus();
        }
      }
    }
  }, [showGate]);

  const markTouched = () => {
    touched.current = true;
  };

  if (showGate) return <NeedsSignalPage kind={info.kind} />;
  return (
    <div onKeyDownCapture={markTouched} onPointerDownCapture={markTouched} onChangeCapture={markTouched} style={{ display: "contents" }}>
      {children}
    </div>
  );
}
