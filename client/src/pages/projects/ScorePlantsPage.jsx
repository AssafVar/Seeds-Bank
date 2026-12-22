import React, { useMemo, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import NeedsSignalAlert from "../../components/offline/NeedsSignalAlert.jsx";
import NeedsSignalPage from "../../components/offline/NeedsSignalPage.jsx";
import ScoreSession from "../../components/traits/ScoreSession.jsx";
import ScoreSetup from "../../components/traits/ScoreSetup.jsx";
import useAuth from "../../hooks/useAuth";
import useConnectivity from "../../hooks/useConnectivity";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import useOfflineAvailable from "../../hooks/useOfflineAvailable";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import useProjectOverview from "../../hooks/useProjectOverview";
import useProjectTraits from "../../hooks/useProjectTraits";
import { linesFromCopies, traitsFromCopies } from "../../libs/bundleScoring";

// /app/projects/:projectId/score. The session lives in memory only: a refresh
// returns to the setup step (every value already saved stays saved).
//
// Offline-capable. With no signal, or with a login that has run out, nothing is
// loaded from the server: the setup works from the copies prepared on this phone
// ("Make available offline"), and a project with no copy shows "Not ready for
// offline". A session already running keeps its own plants and is never replaced.
export default function ScorePlantsPage() {
  const { projectId } = useParams();
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const expired = activeUser?.expired === true;
  const { status: connection } = useConnectivity();
  const bundles = useOfflineBundles();
  const { blocked, reason: storageReason } = useOfflineAvailable();
  const copyFirst = expired || connection === "offline";
  const overview = useProjectOverview({ userId, projectId, enabled: !copyFirst });
  const traits = useProjectTraits({ userId, projectId, enabled: !copyFirst });
  const [session, setSession] = useState(null);
  const copyMode = copyFirst;
  const copies = useMemo(() => bundles.list.filter((b) => b.projectId === projectId), [bundles.list, projectId]);
  const copyLines = useMemo(() => linesFromCopies(copies), [copies]);
  const copyTraits = useMemo(() => traitsFromCopies(copies), [copies]);
  const projectName = overview.headers?.project_name ?? copies[0]?.summary?.projectName ?? "";
  const rawPopulation = searchParams.get("population");
  const initialPopulationId = rawPopulation && /^[1-9]\d{0,9}$/.test(rawPopulation) ? Number(rawPopulation) : null;
  useDocumentTitle("Score plants");

  const rawLine = searchParams.get("line");
  const initialLineId = rawLine && /^[1-9]\d{0,8}$/.test(rawLine) ? Number(rawLine) : null;
  const backTo = location.state?.from ?? (copyMode ? "/app" : `/app/projects/${projectId}/lines`);
  const exit = () => navigate(backTo);
  const setupLines = copyMode ? copyLines : overview.lines;
  const populationNames = useMemo(
    () => Object.fromEntries(setupLines.flatMap((l) => (l.populations ?? []).map((p) => [p.id, p.name]))),
    [setupLines]
  );

  const active = session && session.projectId === projectId ? session : null;
  const loadingBody = (
    <Box role="status" aria-label="Loading" sx={{ display: "grid", gap: 1.5, maxWidth: 560 }}>
      <Skeleton variant="text" width="40%" height={36} />
      <Skeleton variant="rounded" height={64} />
      <Skeleton variant="rounded" height={64} />
      <Skeleton variant="rounded" height={48} />
    </Box>
  );
  // The copies are read once the phone's store is open; when it cannot be opened there are none.
  const copiesLoading = copyMode && !bundles.loaded && !blocked && !storageReason;
  let body;
  if (active) {
    // A running session keeps its own plants: losing signal never replaces it.
    body = <ScoreSession key={projectId} userId={userId} projectId={projectId} {...active} populationNames={active.populationNames ?? populationNames} onExit={exit} />;
  } else if (copyMode) {
    if (copiesLoading) {
      body = loadingBody;
    } else if (copies.length === 0) {
      // Nothing prepared for this project.
      body = <NeedsSignalPage kind="project" />;
    } else {
      body = (
        <ScoreSetup
          userId={userId}
          projectId={projectId}
          projectName={projectName}
          traits={copyTraits}
          lines={copyLines}
          initialLineId={null}
          initialPopulationId={initialPopulationId}
          copyMode
          backTo={backTo}
          onStart={(s) => setSession({ ...s, projectId, populationNames })}
        />
      );
    }
  } else if (overview.status === "loading" || traits.status === "loading") {
    body = loadingBody;
  } else if (overview.status === "error") {
    const noAccess = overview.loadError?.kind === "no-access";
    body = !noAccess && overview.loadError?.status == null && !overview.loadError?.response ? (
      <NeedsSignalAlert what="This project" onRetry={overview.retry} />
    ) : (
      <Alert
        severity="error"
        action={
          noAccess ? (
            <Button color="inherit" component={RouterLink} to="/app/projects" sx={{ minHeight: 44 }}>Back to projects</Button>
          ) : (
            <Button color="inherit" onClick={overview.retry} sx={{ minHeight: 44 }}>Retry</Button>
          )
        }
      >
        {noAccess ? "You do not have access to this project." : "Could not load this project. Check your connection and try again."}
      </Alert>
    );
  } else if (traits.status === "error") {
    body = traits.noResponse ? (
      <Alert severity="info" variant="outlined" role="note" icon={<CloudOffOutlinedIcon fontSize="inherit" />} sx={{ alignItems: "center", color: "text.primary" }} action={<Button color="inherit" onClick={traits.retry} sx={{ minHeight: 44 }}>Try again</Button>}>
        Needs signal. The traits for this project are not on this phone yet.
      </Alert>
    ) : (
      <Alert severity="error" action={<Button color="inherit" onClick={traits.retry} sx={{ minHeight: 44 }}>Retry</Button>}>
        Could not load the traits. Check your connection and try again.
      </Alert>
    );
  } else {
    body = (
      <ScoreSetup
        userId={userId}
        projectId={projectId}
        projectName={projectName}
        traits={traits.traits}
        lines={overview.lines}
        initialLineId={initialLineId}
        initialPopulationId={initialPopulationId}
        backTo={backTo}
        onStart={(s) => setSession({ ...s, projectId, populationNames })}
      />
    );
  }

  return (
    <Box>
      {!active && copyMode && (
        <Breadcrumbs aria-label="Breadcrumb" sx={{ mb: 2 }}>
          <Typography component={RouterLink} to="/app" color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>Home</Typography>
          <Typography variant="body2" color="text.primary">Score plants</Typography>
        </Breadcrumbs>
      )}
      {!active && !copyMode && (
        <Breadcrumbs aria-label="Breadcrumb" sx={{ mb: 2 }}>
          <Typography component={RouterLink} to="/app/projects" color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>Projects</Typography>
          <Typography component={RouterLink} to={`/app/projects/${projectId}/lines`} color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>
            {overview.headers?.project_name ?? "Project"}
          </Typography>
          <Typography variant="body2" color="text.primary">Score plants</Typography>
        </Breadcrumbs>
      )}
      {body}
    </Box>
  );
}
