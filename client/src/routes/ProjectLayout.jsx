import React from "react";
import { Link as RouterLink, Outlet, useLocation, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import NeedsSignalAlert from "../components/offline/NeedsSignalAlert.jsx";
import ProjectHeader from "../components/projects/ProjectHeader.jsx";
import ProjectTabsBar from "../components/projects/ProjectTabsBar.jsx";
import useAuth from "../hooks/useAuth";
import useConnectivity from "../hooks/useConnectivity";
import useProjectOverview from "../hooks/useProjectOverview";
import { getProjectSections } from "../nav/navRegistry";

function LayoutSkeleton() {
  return (
    <Box role="status" aria-label="Loading project" sx={{ display: "grid", gap: 1.5 }}>
      <Skeleton variant="text" width={160} />
      <Skeleton variant="text" width="40%" height={44} />
      <Skeleton variant="text" width="25%" />
      <Skeleton variant="rounded" height={44} />
      <Skeleton variant="rounded" height={240} />
    </Box>
  );
}

function LayoutError({ loadError, onRetry }) {
  const { status } = useConnectivity();
  const noAccess = loadError?.kind === "no-access";
  // With no signal and no answer at all the load did not fail, it could not start: a neutral
  // note, not a red alert. A server answer (500, 403, 404) keeps the red alert below.
  if (status === "offline" && !noAccess && loadError?.status == null) {
    return <NeedsSignalAlert what="This project" onRetry={onRetry} sx={{ mt: 1 }} />;
  }
  return (
    <Alert
      severity="error"
      sx={{ mt: 1 }}
      action={
        noAccess ? (
          <Button color="inherit" component={RouterLink} to="/app/projects" sx={{ minHeight: 44 }}>
            Back to projects
          </Button>
        ) : (
          <Button color="inherit" onClick={onRetry} sx={{ minHeight: 44 }}>
            Retry
          </Button>
        )
      }
    >
      {noAccess ? "You do not have access to this project." : "Could not load this project. Check your connection and try again."}
    </Alert>
  );
}

// Parent of a project's sections (lines | fields | varieties | traits | inventory). Loads the project
// overview once, shows the header and tabs, and hands the data to the section
// through the outlet context. It stays mounted while the tabs switch.
function ProjectLayout() {
  const { projectId } = useParams();
  const { pathname } = useLocation();
  const { activeUser } = useAuth();
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const userId = activeUser?.userId;
  const overview = useProjectOverview({ userId, projectId });

  if (overview.status === "loading") return <LayoutSkeleton />;
  if (overview.status === "error") return <LayoutError loadError={overview.loadError} onRetry={overview.retry} />;

  const segment = pathname.split("/").filter(Boolean)[3];
  const active = getProjectSections().find((s) => s.path === segment)?.id;

  return (
    <Box>
      <ProjectHeader name={overview.headers?.project_name} lines={overview.lines} isPhone={isPhone} />
      <ProjectTabsBar projectId={projectId} value={active} />
      <Outlet context={{ userId, projectId, project: overview.headers, overview }} />
    </Box>
  );
}

export default ProjectLayout;
