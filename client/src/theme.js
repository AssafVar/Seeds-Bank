import { createTheme } from "@mui/material/styles";
import { getTokens } from "./tokens";

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

// Touch screens (a finger, not a mouse) get 44px targets everywhere.
const COARSE = "@media (pointer: coarse)";
const touchTarget = { minHeight: 44 };

const focusRing = ({ theme }) => ({
  "&.Mui-focusVisible, &:focus-visible": {
    outline: `2px solid ${theme.palette.primary.main}`,
    outlineOffset: 2,
  },
});

// Builds the MUI theme for a colour mode ("light" | "dark"). Colours come from
// tokens.js; components read theme.palette or the matching CSS variables.
const buildTheme = (mode) => {
  const t = getTokens(mode);
  return createTheme({
    palette: {
      mode,
      primary: { main: t.primary, light: t.primaryLight, dark: t.primaryDark, contrastText: t.onPrimary },
      secondary: { main: t.secondary, light: t.secondaryLight, dark: t.secondaryDark, contrastText: t.onAccent },
      // Much of the app uses color="success" as the brand colour; keep it
      // aliased to primary until the pages are redesigned.
      success: { main: t.primary, light: t.primaryLight, dark: t.primaryDark, contrastText: t.onPrimary },
      error: { main: t.error, contrastText: t.onAccent },
      info: { main: t.info, contrastText: t.onAccent },
      warning: { main: t.warning, contrastText: t.onAccent },
      background: { default: t.background, paper: t.paper },
      text: { primary: t.textPrimary, secondary: t.textSecondary },
      divider: t.divider,
    },
    shape: { borderRadius: 8 },
    typography: {
      fontFamily: SANS,
      fontSize: 14,
      body1: { lineHeight: 1.45 },
      body2: { lineHeight: 1.45 },
      // Existing pages use h3 as their page headline, so for now h3 carries
      // the mockup's page-title look; redesigned pages move to h1 later.
      h1: { fontSize: "1.625rem", fontWeight: 650, letterSpacing: "-0.01em", "@media (max-width:599.95px)": { fontSize: "1.3125rem" } },
      h2: { fontSize: "1rem", fontWeight: 600 },
      h3: { fontSize: "1.625rem", fontWeight: 650, letterSpacing: "-0.01em", "@media (max-width:599.95px)": { fontSize: "1.3125rem" } },
      h4: { fontSize: "1.125rem", fontWeight: 600 },
      h5: { fontSize: "1rem", fontWeight: 600 },
      h6: { fontSize: "0.875rem", fontWeight: 600 },
      caption: { fontSize: "0.75rem" },
      button: { textTransform: "none" },
    },
    components: {
      MuiCssBaseline: {
        styleOverrides: {
          // viewport-fit=cover (index.html) turns on env(safe-area-inset-*); keep content clear
          // of a notch at the sides in landscape. The bottom inset is handled by the tab bar.
          body: { margin: 0, paddingLeft: "env(safe-area-inset-left)", paddingRight: "env(safe-area-inset-right)" },
          // Leaflet draws its popups white with dark text; follow the colour mode instead.
          ".leaflet-popup-content-wrapper, .leaflet-popup-tip": {
            background: "var(--color-paper)",
            color: "var(--color-text-primary)",
          },
          ".leaflet-container a.leaflet-popup-close-button": { color: "var(--color-muted)" },
          // Leaflet's zoom buttons are 30px; make them a full finger target on touch screens.
          [COARSE]: {
            ".leaflet-bar a, .leaflet-touch .leaflet-bar a": { width: 44, height: 44, lineHeight: "44px" },
          },
        },
      },
      MuiButtonBase: { styleOverrides: { root: focusRing } },
      MuiChip: { styleOverrides: { root: focusRing } },
      MuiLink: { styleOverrides: { root: focusRing } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { textTransform: "none", borderRadius: 8, fontWeight: 600, [COARSE]: touchTarget } },
      },
      // Dense "small" buttons stay compact for a mouse, but reach 44px under a finger.
      MuiToggleButton: { styleOverrides: { root: { [COARSE]: touchTarget } } },
      MuiIconButton: { styleOverrides: { root: { [COARSE]: { ...touchTarget, minWidth: 44 } } } },
      MuiCard: { styleOverrides: { root: { borderRadius: 8, backgroundImage: "none" } } },
      MuiPaper: { styleOverrides: { root: { backgroundImage: "none" } } },
      MuiDialog: {
        styleOverrides: {
          paper: { borderRadius: 12, boxShadow: "none", border: "1px solid var(--color-divider)" },
        },
      },
      MuiOutlinedInput: { styleOverrides: { root: { borderRadius: 8 } } },
    },
  });
};

export default buildTheme;
