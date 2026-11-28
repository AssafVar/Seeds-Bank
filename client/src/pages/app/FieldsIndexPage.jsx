import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";

// Fields are listed per project today, so this page points to the projects.
function FieldsIndexPage() {
  return (
    <Box>
      <Typography variant="h3" component="h1" sx={{ mb: 1 }}>
        Fields
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Pick a project to see its fields.
      </Typography>
      <Button component={RouterLink} to="/app/projects" variant="contained" sx={{ minHeight: 44 }}>
        Go to Projects
      </Button>
    </Box>
  );
}

export default FieldsIndexPage;
