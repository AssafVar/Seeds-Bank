import React, { useCallback, useEffect, useState } from "react";
import Box from "@mui/material/Box";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import useAuth from "../../hooks/useAuth.js";
import { getUserProjectsList } from "../../services/serverCalls.js";
import ProjectModal from "../modals/ProjectModal.jsx";
import ProjectsTable, { ProjectsEmpty, ProjectsError, ProjectsSkeleton } from "./ProjectsTable.jsx";

// Loads the user's projects and shows them as a table (phone: a list).
// `newProjectOpen` / `onNewProjectClose` let the page header open the dialog.
function ProjectList({ newProjectOpen, onNewProjectClose, onNewProject }) {
  const { activeUser } = useAuth();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const userId = activeUser?.userId;
  const [status, setStatus] = useState("loading");
  const [projects, setProjects] = useState([]);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const data = await getUserProjectsList(userId);
      setProjects(Array.isArray(data) ? data : []);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [userId]);

  useEffect(() => {
    load();
  }, [load]);

  let content;
  if (status === "loading") content = <ProjectsSkeleton />;
  else if (status === "error") content = <ProjectsError onRetry={load} />;
  else if (projects.length === 0) content = <ProjectsEmpty onNewProject={onNewProject} />;
  else content = <ProjectsTable projects={projects} isMobile={isMobile} />;

  return (
    <Box>
      {content}
      {newProjectOpen && <ProjectModal isOpenModal handleModal={onNewProjectClose} onCreated={load} />}
    </Box>
  );
}

export default ProjectList;
