// Single source of truth for the app's colours. theme.js builds the MUI theme
// from these, and applyCssVariables writes the same values onto :root as CSS
// custom properties so plain CSS, SVG attributes and Leaflet's inline styles
// follow the colour mode too.
export const lightTokens = {
  background: "#F4F7F6",
  paper: "#FFFFFF",
  surface2: "#EBF1EF",
  textPrimary: "#14201C",
  textSecondary: "#586862",
  divider: "#DDE5E2",
  primary: "#0F766E",
  primaryLight: "#3E9A92",
  primaryDark: "#0A5750",
  primaryRgb: "15, 118, 110",
  onPrimary: "#FFFFFF",
  onAccent: "#FFFFFF",
  primaryTint: "#E1F1EE",
  secondary: "#B45309",
  secondaryLight: "#D97B2B",
  secondaryDark: "#8A3F06",
  secondaryRgb: "180, 83, 9",
  error: "#B3261E",
  info: "#0B5C99",
  warning: "#A04800",
};

export const darkTokens = {
  background: "#0D1412",
  paper: "#141D1A",
  surface2: "#1B2724",
  textPrimary: "#E6EEEB",
  textSecondary: "#98AAA3",
  divider: "#27352F",
  primary: "#4CC9B0",
  primaryLight: "#7FDCC8",
  primaryDark: "#2FA48D",
  primaryRgb: "76, 201, 176",
  onPrimary: "#04201B",
  onAccent: "#04201B",
  primaryTint: "#16332D",
  secondary: "#F0A24A",
  secondaryLight: "#F6BB78",
  secondaryDark: "#C77E2A",
  secondaryRgb: "240, 162, 74",
  error: "#FF8F86",
  info: "#63B3ED",
  warning: "#F0A24A",
};

export const getTokens = (mode) => (mode === "dark" ? darkTokens : lightTokens);

// Writes the active tokens onto :root. Existing --color-* names are kept
// because Leaflet, SVG and the styles/ objects already read them.
export const applyCssVariables = (mode) => {
  const t = getTokens(mode);
  const root = document.documentElement;
  const set = (name, value) => root.style.setProperty(name, value);
  set("--color-primary", t.primary);
  set("--color-primary-light", t.primaryLight);
  set("--color-primary-dark", t.primaryDark);
  set("--color-primary-rgb", t.primaryRgb);
  set("--color-secondary", t.secondary);
  set("--color-secondary-light", t.secondaryLight);
  set("--color-secondary-dark", t.secondaryDark);
  set("--color-secondary-rgb", t.secondaryRgb);
  set("--color-background", t.background);
  set("--color-paper", t.paper);
  set("--color-text-primary", t.textPrimary);
  set("--color-text-secondary", t.textSecondary);
  set("--color-divider", t.divider);
  set("--color-muted", t.textSecondary);
  set("--color-surface-2", t.surface2);
  set("--color-primary-tint", t.primaryTint);
  set("--color-error", t.error);
  set("--color-on-primary", t.onPrimary);
  set("--rail-w", "224px");
  set("--radius", "8px");
  root.setAttribute("data-theme", mode);
  root.style.colorScheme = mode;
};
