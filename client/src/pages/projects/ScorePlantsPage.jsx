import React, { useMemo, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import ScoreSession from "../../components/traits/ScoreSession.jsx";
import ScoreSetup from "../../components/traits/ScoreSetup.jsx";
import useAuth from "../../hooks/useAuth";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import useProjectOverview from "../../hooks/useProjectOverview";
import useProjectTraits from "../../hooks/useProjectTraits";

// /app/projects/:projectId/score. The session lives in memory only: a refresh
// returns to the setup step (every value already saved stays saved).
export default function ScorePlantsPage() {
  const { projectId } = useParams();
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const overview = useProjectOverview({ userId, projectId });
  const traits = useProjectTraits({ userId, projectId });
  const [session, setSession] = useState(null);
  useDocumentTitle("Score plants");

  const rawLine = searchParams.get("line");
  const initialLineId = rawLine && /^[1-9]\d{0,8}$/.test(rawLine) ? Number(rawLine) : null;
  const backTo = location.state?.from ?? `/app/projects/${projectId}/lines`;
  const exit = () => navigate(backTo);
  const populationNames = useMemo(
    () => Object.fromEntries(overview.lines.flatMap((l) => (l.populations ?? []).map((p) => [p.id, p.name]))),
    [overview.lines]
  );

  const active = session && session.projectId === projectId ? session : null;
  let body;
  if (overview.status === "loading" || traits.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading" sx={{ display: "grid", gap: 1.5, maxWidth: 560 }}>
        <Skeleton variant="text" width="40%" height={36} />
        <Skeleton variant="rounded" height={64} />
        <Skeleton variant="rounded" height={64} />
        <Skeleton variant="rounded" height={48} />
      </Box>
    );
  } else if (overview.status === "error") {
    const noAccess = overview.loadError?.kind === "no-access";
    body = (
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
    body = (
      <Alert severity="error" action={<Button color="inherit" onClick={traits.retry} sx={{ minHeight: 44 }}>Retry</Button>}>
        Could not load the traits. Check your connection and try again.
      </Alert>
    );
  } else if (active) {
    body = <ScoreSession key={projectId} userId={userId} projectId={projectId} {...active} populationNames={populationNames} onExit={exit} />;
  } else {
    body = (
      <ScoreSetup
        userId={userId}
        projectId={projectId}
        traits={traits.traits}
        lines={overview.lines}
        initialLineId={initialLineId}
        backTo={backTo}
        onStart={(s) => setSession({ ...s, projectId })}
      />
    );
  }

  return (
    <Box>
      {!active && (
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
