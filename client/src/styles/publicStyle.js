// Shared look of the public (signed-out) site: direction A, "product page".
// Colours come from the MUI theme, so light and dark both work.

export const eyebrowSx = {
  fontSize: "0.74rem",
  fontWeight: 700,
  letterSpacing: "0.07em",
  textTransform: "uppercase",
  color: "primary.main",
};

export const cardSx = {
  border: "1px solid",
  borderColor: "divider",
  borderRadius: 1,
  bgcolor: "background.paper",
};

// A feature or step card: 16px padding, children stacked.
export const cardBodySx = { ...cardSx, p: 2, display: "grid", gap: 0.75, alignContent: "start" };

export const sectionSx = { py: { xs: 3.5, sm: 5.5 } };

export const sectionHeadingSx = {
  fontSize: { xs: "1.2rem", sm: "1.45rem" },
  fontWeight: 650,
  letterSpacing: "-0.01em",
};

// Page title used by the News, Climate, About and sign-in pages.
export const pageTitleSx = {
  fontSize: { xs: "1.6rem", sm: "1.9rem" },
  fontWeight: 700,
  letterSpacing: "-0.02em",
  lineHeight: 1.15,
};
