// Shared style objects for the Select page. Colours come from the MUI theme only.
export const srOnlySx = { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

// Fill and text for a decision. Discard is neutral on purpose: it is a normal
// choice, not an error. Every pair is a theme token pair with strong contrast.
export const decisionTone = (theme, decision) => {
  const p = theme.palette;
  switch (decision) {
    case "keep":
      return { bg: p.primary.main, fg: p.primary.contrastText };
    case "maybe":
      return { bg: p.secondary.main, fg: p.secondary.contrastText };
    case "discard":
      return { bg: p.text.primary, fg: p.background.paper };
    default:
      return null;
  }
};

// The 4 px edge on a decided card or row.
export const decisionEdgeSx = (decision) => (theme) => {
  const tone = decisionTone(theme, decision);
  return { borderLeft: 4, borderLeftStyle: "solid", borderLeftColor: tone ? tone.bg : "transparent" };
};

export const flatPanelSx = { borderRadius: 2, p: 2 };
export const touchSx = { minHeight: 44 };
