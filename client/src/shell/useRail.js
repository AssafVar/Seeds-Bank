import { useCallback, useEffect, useState } from "react";
import useMediaQuery from "@mui/material/useMediaQuery";
import { RAIL_PUSH_BREAKPOINT, RAIL_STORAGE_KEY } from "./constants";

// Strict parse: only the two known strings count, anything else is "expanded".
function readSavedChoice() {
  try {
    const value = localStorage.getItem(RAIL_STORAGE_KEY);
    return value === "collapsed" ? "collapsed" : "expanded";
  } catch (e) {
    return "expanded";
  }
}

function saveChoice(choice) {
  try {
    localStorage.setItem(RAIL_STORAGE_KEY, choice);
  } catch (e) {
    // not persisted; the choice still applies for this session
  }
}

// True when a keystroke is going to a text field, where "[" must stay a character.
function isTypingTarget(target) {
  if (!target || !target.tagName) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable === true;
}

// Rail state. At >= 1280px the saved choice applies and the rail pushes the
// content. Below that the rail is always a collapsed strip and "expand" opens
// an overlay that is never persisted.
export default function useRail({ enabled = true } = {}) {
  const isWide = useMediaQuery(`(min-width:${RAIL_PUSH_BREAKPOINT}px)`, { noSsr: true });
  const [choice, setChoice] = useState(readSavedChoice);
  const [overlayOpen, setOverlayOpen] = useState(false);

  // Resizing up to the wide layout drops any open overlay.
  useEffect(() => {
    if (isWide) setOverlayOpen(false);
  }, [isWide]);

  const toggle = useCallback(() => {
    if (isWide) {
      setChoice((current) => {
        const next = current === "collapsed" ? "expanded" : "collapsed";
        saveChoice(next);
        return next;
      });
    } else {
      setOverlayOpen((open) => !open);
    }
  }, [isWide]);

  const closeOverlay = useCallback(() => setOverlayOpen(false), []);

  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== "[" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      if (isTypingTarget(e.target)) return;
      toggle();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [enabled, toggle]);

  return {
    isWide,
    // What the in-layout rail looks like: the saved choice when wide, always collapsed otherwise.
    collapsed: isWide ? choice === "collapsed" : true,
    overlayOpen,
    toggle,
    closeOverlay,
  };
}
