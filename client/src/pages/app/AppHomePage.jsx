import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import FolderOutlinedIcon from "@mui/icons-material/FolderOutlined";
import GrassIcon from "@mui/icons-material/Grass";
import useAuth from "../../hooks/useAuth";

// Placeholder app home; a later redesign replaces it with the real dashboard.
function AppHomePage() {
  const { activeUser } = useAuth();
  const title = activeUser?.userName ? `Welcome ${activeUser.userName}` : "Welcome";
  return (
    <Box>
      <Typography variant="h3" component="h1" sx={{ mb: 1 }}>
        {title}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>
        Pick up where you left off.
      </Typography>
      <Box sx={{ display: "flex", gap: 2, flexWrap: "wrap" }}>
        <Button component={RouterLink} to="/app/projects" variant="contained" startIcon={<FolderOutlinedIcon />} sx={{ minHeight: 44 }}>
          Projects
        </Button>
        <Button component={RouterLink} to="/app/fields" variant="outlined" startIcon={<GrassIcon />} sx={{ minHeight: 44 }}>
          Fields
        </Button>
      </Box>
    </Box>
  );
}

export default AppHomePage;
