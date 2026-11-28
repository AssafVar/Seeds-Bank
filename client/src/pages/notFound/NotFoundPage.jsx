import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";

function NotFoundPage({ homeTo = "/", homeLabel = "Go to the home page" }) {
  return (
    <Box sx={{ py: 4 }}>
      <Typography variant="h3" component="h1" sx={{ mb: 1 }}>
        Page not found
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        The page you are looking for does not exist or has moved.
      </Typography>
      <Button component={RouterLink} to={homeTo} variant="contained" sx={{ minHeight: 44 }}>
        {homeLabel}
      </Button>
    </Box>
  );
}

export default NotFoundPage;
