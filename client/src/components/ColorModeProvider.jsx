import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import ColorModeContext from "../contexts/ColorModeContext";
import buildTheme from "../theme";
import { applyCssVariables } from "../tokens";

export const COLOR_MODE_KEY = "sb-color-mode";
const LEGACY_THEME_KEY = "sb-theme-id";
const DARK_QUERY = "(prefers-color-scheme: dark)";

// Only the two known strings are accepted; anything else counts as "nothing stored".
function readStoredMode() {
  try {
    const value = localStorage.getItem(COLOR_MODE_KEY);
    return value === "light" || value === "dark" ? value : null;
  } catch (e) {
    return null;
  }
}

function systemMode() {
  try {
    return window.matchMedia && window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
  } catch (e) {
    return "light";
  }
}

function ColorModeProvider({ children }) {
  // Computed synchronously on first render so there is no flash of the wrong mode.
  const [stored, setStored] = useState(readStoredMode);
  const [system, setSystem] = useState(systemMode);
  const mode = stored ?? system;

  // With nothing stored the OS preference wins and is followed live.
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const query = window.matchMedia(DARK_QUERY);
    const onChange = (e) => setSystem(e.matches ? "dark" : "light");
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  // The retired palette picker's key is dead weight now.
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_THEME_KEY);
    } catch (e) {
      // storage unavailable; nothing to clean up
    }
  }, []);

  useLayoutEffect(() => {
    applyCssVariables(mode);
  }, [mode]);

  const muiTheme = useMemo(() => buildTheme(mode), [mode]);

  // The browser bar colour follows the chosen mode, not only the OS setting
  // (index.html's two media-query tags cover the first paint).
  useEffect(() => {
    const color = mode === "dark" ? muiTheme.palette.background.default : muiTheme.palette.primary.main;
    document.querySelectorAll('meta[name="theme-color"]').forEach((tag) => tag.setAttribute("content", color));
  }, [mode, muiTheme]);

  // "system" is not stored: removing the key means "follow the device", which
  // is also what every browser without the key already does.
  const setMode = useCallback((next) => {
    if (next !== "light" && next !== "dark" && next !== "system") return;
    try {
      if (next === "system") localStorage.removeItem(COLOR_MODE_KEY);
      else localStorage.setItem(COLOR_MODE_KEY, next);
    } catch (e) {
      // not persisted; still applies for this session
    }
    setStored(next === "system" ? null : next);
  }, []);

  const toggleMode = useCallback(() => setMode(mode === "dark" ? "light" : "dark"), [mode, setMode]);

  const preference = stored ?? "system";
  const value = useMemo(() => ({ mode, preference, setMode, toggleMode }), [mode, preference, setMode, toggleMode]);

  return (
    <ColorModeContext.Provider value={value}>
      <ThemeProvider theme={muiTheme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    </ColorModeContext.Provider>
  );
}

export default ColorModeProvider;
