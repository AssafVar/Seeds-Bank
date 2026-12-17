// Shared style objects for the offline states. Colours come from the MUI theme
// only, so every palette works in light and dark.
export const TARGET = { minHeight: 44, minWidth: 44 };

export const focusRing = {
  "&:focus-visible": { outline: "2px solid", outlineColor: (t) => t.palette.primary.main, outlineOffset: 2 },
};

// The Offline chip: neutral, outlined, 32 px tall inside a 44 px slot.
export const offlineChipSx = {
  display: "inline-flex",
  alignItems: "center",
  gap: 0.5,
  px: 1.25,
  minHeight: 32,
  borderRadius: 4,
  border: 1,
  borderColor: "divider",
  color: "text.primary",
  fontSize: "0.8125rem",
  fontWeight: 600,
  flexShrink: 0,
  whiteSpace: "nowrap",
};

// The status slot keeps 44 px of height so a tappable chip (PR 7) needs no layout change.
export const statusSlotSx = { display: "inline-flex", alignItems: "center", justifyContent: "flex-end", minHeight: 44, flexShrink: 0 };

// The caption under a button that needs signal.
export const needsSignalCaptionSx = {
  display: "flex",
  alignItems: "center",
  gap: 0.5,
  mt: 0.5,
  color: "text.secondary",
  fontSize: 12,
  lineHeight: 1.3,
  // In a flex row of buttons: its own line under the row, right-aligned.
  flexBasis: "100%",
  justifyContent: "flex-end",
  order: 99,
};

// The look of a button that is aria-disabled: MUI's disabled colours, flat.
export const dimmedButtonSx = {
  cursor: "default",
  boxShadow: "none",
  "&, &:hover": {
    color: (t) => t.palette.action.disabled,
    backgroundColor: (t) => (t.palette.action.disabledBackground),
  },
  "&.MuiButton-outlined, &.MuiButton-outlined:hover, &.MuiButton-text, &.MuiButton-text:hover": {
    backgroundColor: "transparent",
  },
};

export const hiddenSx = {
  position: "absolute",
  width: "1px",
  height: "1px",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
};
