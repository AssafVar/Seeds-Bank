import { createTheme } from "@mui/material/styles";
import { getTokens } from "./tokens";

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
export const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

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
        styleOverrides: { body: { margin: 0 } },
      },
      MuiButtonBase: { styleOverrides: { root: focusRing } },
      MuiChip: { styleOverrides: { root: focusRing } },
      MuiLink: { styleOverrides: { root: focusRing } },
      MuiButton: {
        defaultProps: { disableElevation: true },
        styleOverrides: { root: { textTransform: "none", borderRadius: 8, fontWeight: 600 } },
      },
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
