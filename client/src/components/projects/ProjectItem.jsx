import { Alert, Box, Button, Typography } from "@mui/material";
import React, { useContext, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import authContext from "../../contexts/AuthContext.js";
import useProjectPedigree from "../../hooks/useProjectPedigree.js";
import { classes } from "../../styles/projectsStyle.js";
import Spinner from "../common/Spinner.jsx";
import PlantsTab from "./PlantsTab.jsx";
import ProjectTabsBar from "./ProjectTabsBar.jsx";
import VarietiesSection from "./VarietiesSection.jsx";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";

const DESKTOP_PAGE_SIZE = 25;
const PHONE_PAGE_SIZE = 20;

// `section` is the project section shown by the route: "lines" (the plants) or "varieties".
function ProjectItem({ section = "lines" }) {
  const { projectId } = useParams();
  const navigate = useNavigate();
  const [desktopPageSize, setDesktopPageSize] = useState(DESKTOP_PAGE_SIZE);
  const { activeUser } = useContext(authContext);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const pageSize = isMobile ? PHONE_PAGE_SIZE : desktopPageSize;

  const pedigree = useProjectPedigree({ userId: activeUser.userId, projectId, pageSize });
  const { status, loadError, headers } = pedigree;

  if (status === "loading") {
    return (
      <Box>
        <Spinner size={48} minHeight={200} />
      </Box>
    );
  }

  if (status === "error") {
    const noAccess = loadError?.kind === "no-access";
    return (
      <Box>
        <Typography variant="h3" style={classes.pageHeadline}>
          Project
        </Typography>
        <Button onClick={() => navigate("/app/projects")} sx={{ mt: 1, minHeight: 44 }}>Return to the Project List</Button>
        <ProjectTabsBar projectId={projectId} value={section} />
        <Alert
          severity="error"
          sx={{ mt: 1 }}
          action={
            noAccess ? (
              <Button color="inherit" onClick={() => navigate("/app/projects")} sx={{ minHeight: 44 }}>
                Back to Projects
              </Button>
            ) : (
              <Button color="inherit" onClick={pedigree.retry} sx={{ minHeight: 44 }}>
                Retry
              </Button>
            )
          }
        >
          {noAccess ? "You do not have access to this project." : "Could not load plants. Check your connection and try again."}
        </Alert>
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h3" style={classes.pageHeadline}>
        project: {headers?.project_name}
      </Typography>
      <Button onClick={() => navigate("/app/projects")} sx={{ mt: 1, minHeight: 44 }}>Return to the Project List</Button>
      <ProjectTabsBar projectId={projectId} value={section} />
      {section === "lines" && (
        <PlantsTab
          pedigree={pedigree}
          userId={activeUser.userId}
          projectId={projectId}
          pageSize={pageSize}
          onPageSize={setDesktopPageSize}
        />
      )}
      {section === "varieties" && <VarietiesSection userId={activeUser.userId} projectId={projectId} />}
    </Box>
  );
}

export default ProjectItem;
