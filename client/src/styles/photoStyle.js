// Shared style objects for plant photos. Colours come from the MUI theme only.
export const TILE = 96;

export const reducedMotion = "@media (prefers-reduced-motion: reduce)";

// The small chip laid over a picture (count, "Cover"): paper with a hairline, so it
// reads on any photo in light and dark palettes.
export const overlayChipSx = {
  display: "inline-flex",
  alignItems: "center",
  gap: 0.25,
  px: 0.5,
  minHeight: 18,
  borderRadius: 1,
  bgcolor: "background.paper",
  color: "text.primary",
  border: 1,
  borderColor: "divider",
  fontSize: 11,
  fontWeight: 700,
  lineHeight: 1.2,
};

// A square button that is at least 44 px to hit even when its picture is smaller.
export const thumbButtonSx = {
  position: "relative",
  p: 0,
  border: 0,
  bgcolor: "transparent",
  cursor: "pointer",
  display: "block",
  flexShrink: 0,
  borderRadius: 1,
  "&::after": { content: '""', position: "absolute", inset: "50% auto auto 50%", width: 44, height: 44, transform: "translate(-50%, -50%)" },
  "&:focus-visible": { outline: "2px solid", outlineColor: (t) => t.palette.primary.main, outlineOffset: 2 },
};

export const stripSx = {
  display: "flex",
  gap: 1,
  overflowX: "auto",
  scrollSnapType: "x proximity",
  // No scrollbar line under the tiles (it shifted the layout); touch, trackpad and the focusable tiles still scroll it.
  scrollbarWidth: "none",
  "&::-webkit-scrollbar": { display: "none" },
  pb: 1,
  pr: 2,
  "& > *": { scrollSnapAlign: "start", flexShrink: 0 },
};
