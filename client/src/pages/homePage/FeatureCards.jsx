import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { CAPABILITIES } from "../about/capabilities";
import { cardBodySx, sectionSx } from "../../styles/publicStyle";

// The first sentence of a capability's description.
const firstSentence = (text) => `${text.split(". ")[0].replace(/\.$/, "")}.`;

function FeatureCards() {
  return (
    <Box
      component="section"
      aria-label="What Seeds Bank does"
      sx={{ ...sectionSx, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(4, 1fr)" } }}
    >
      {CAPABILITIES.slice(0, 4).map(({ icon: Icon, title, description }) => (
        <Box key={title} sx={cardBodySx}>
          <Icon color="primary" />
          <Typography variant="h2" sx={{ fontSize: "1rem", fontWeight: 650 }}>
            {title}
          </Typography>
          <Typography color="text.secondary" sx={{ fontSize: "0.9rem" }}>{firstSentence(description)}</Typography>
        </Box>
      ))}
    </Box>
  );
}

export default FeatureCards;
