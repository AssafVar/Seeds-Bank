import React, { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import ProjectList from "../../components/projects/ProjectList";

function UserProjectsPage() {
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const open = () => setNewProjectOpen(true);

  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, flexWrap: "wrap", mb: 2.5 }}>
        <Typography variant="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
          Projects
        </Typography>
        <Button variant="contained" startIcon={<AddIcon />} onClick={open} sx={{ minHeight: 44 }}>
          New project
        </Button>
      </Box>
      <ProjectList newProjectOpen={newProjectOpen} onNewProjectClose={() => setNewProjectOpen(false)} onNewProject={open} />
    </Box>
  );
}

export default UserProjectsPage;
