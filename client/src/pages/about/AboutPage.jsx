import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import useSignedInUser from "../../hooks/useSignedInUser";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { cardBodySx, cardSx, eyebrowSx, pageTitleSx, sectionSx } from "../../styles/publicStyle";
import { CAPABILITIES } from "./capabilities";

// About and Functionality in one page (/functionality redirects here).
function AboutPage() {
  const activeUser = useSignedInUser();
  useDocumentTitle("About · Seeds Bank");

  return (
    <Box sx={{ ...sectionSx, display: "grid", gap: 3.75 }}>
      <Box sx={{ maxWidth: "60ch", display: "grid", gap: 1.25 }}>
        <Typography component="span" sx={eyebrowSx}>About Seeds Bank</Typography>
        <Typography variant="h1" sx={{ ...pageTitleSx, fontSize: { xs: "1.6rem", sm: "2.1rem" } }}>
          One place for a breeding program, from a single seedling to a mapped pedigree.
        </Typography>
        <Typography color="text.secondary">
          Whether you breed professionally or are just starting, it keeps lineage, crosses and decisions together, so you
          spend less time in spreadsheets.
        </Typography>
      </Box>

      <Box
        component="ul"
        aria-label="What Seeds Bank does"
        sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(3, 1fr)" } }}
      >
        {CAPABILITIES.map(({ icon: Icon, title, description }) => (
          <Box component="li" key={title} sx={cardBodySx}>
            <Icon color="primary" />
            <Typography variant="h2" component="h2" sx={{ fontSize: "1rem" }}>{title}</Typography>
            <Typography color="text.secondary" sx={{ fontSize: "0.92rem" }}>{description}</Typography>
          </Box>
        ))}
      </Box>

      <Box sx={{ ...cardSx, p: 2, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, flexWrap: "wrap" }}>
        <Box>
          <Typography variant="h2" component="h2" sx={{ fontSize: "1rem" }}>Trait selection</Typography>
          <Typography color="text.secondary" sx={{ fontSize: "0.92rem" }}>
            Rank lines by the traits you care about and see the best crosses.
          </Typography>
        </Box>
        <Chip label="Coming soon" color="warning" variant="outlined" size="small" />
      </Box>

      <Box>
        {activeUser ? (
          <Button component={RouterLink} to="/app" variant="contained" sx={{ minHeight: 44 }}>
            Open the app
          </Button>
        ) : (
          <Button component={RouterLink} to="/signup" variant="contained" sx={{ minHeight: 44 }}>
            Create account
          </Button>
        )}
      </Box>
    </Box>
  );
}

export default AboutPage;
