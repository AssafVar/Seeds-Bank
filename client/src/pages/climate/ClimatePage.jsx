import React from "react";
import Box from "@mui/material/Box";
import PageHeadline from "../../components/headline/PageHeadline";
import LocationInfo from "../../components/locationInfo/LocationInfo";
import useSignedInUser from "../../hooks/useSignedInUser";
import useDocumentTitle from "../../hooks/useDocumentTitle";

// Public at /climate (no account needed) and inside the app shell at /app/climate.
function ClimatePage() {
  const activeUser = useSignedInUser();
  useDocumentTitle("Climate · Seeds Bank");

  return (
    <Box sx={{ py: { xs: 2, sm: 3 } }}>
      <PageHeadline
        eyebrow="Climate"
        title="Climate explorer"
        subtitle={`Compare temperature, rain and vapor pressure deficit for any place.${activeUser ? "" : " No account needed."}`}
      />
      <LocationInfo />
    </Box>
  );
}

export default ClimatePage;
