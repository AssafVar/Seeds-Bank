// Shared style objects for the breeder home (/app). Colours come from the MUI theme.
export const panelSx = {
  bgcolor: "background.paper",
  border: 1,
  borderColor: "divider",
  borderRadius: 2,
};

export const sectionHeadSx = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 1,
  mt: 3.25,
  mb: 1.25,
  minHeight: 36,
};

export const sectionTitleSx = { fontSize: 18, fontWeight: 700, m: 0 };

export const rowGrid = "minmax(0,1fr) 90px 90px 120px 36px";

export const touchSx = { minHeight: 44 };

export const iconDotSx = {
  width: 30,
  height: 30,
  borderRadius: "50%",
  bgcolor: "action.selected",
  color: "primary.main",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
};
