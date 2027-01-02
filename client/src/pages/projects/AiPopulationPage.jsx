import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useParams } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Breadcrumbs from "@mui/material/Breadcrumbs";
import Button from "@mui/material/Button";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AiConsentSheet from "../../components/ai/AiConsentSheet.jsx";
import AiRunProgress from "../../components/ai/AiRunProgress.jsx";
import AiStartCard from "../../components/ai/AiStartCard.jsx";
import AiTraitApproval from "../../components/ai/AiTraitApproval.jsx";
import usePopulationAiRun from "../../hooks/usePopulationAiRun";
import useAiStatus from "../../hooks/useAiStatus";
import useAuth from "../../hooks/useAuth";
import useConnectivity from "../../hooks/useConnectivity";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import useProjectOverview from "../../hooks/useProjectOverview";
import useProjectTraits from "../../hooks/useProjectTraits";
import { AI_LOAD_FAILED, AI_NOT_AVAILABLE } from "../../libs/aiNotice";
import { groupsPath } from "../../libs/aiGroups";
import { markSeen, unmarkSeen } from "../../libs/aiSeen";
import { isActiveStatus, scorePlan, startErrorCopy } from "../../libs/aiPopulation";
import { isIdParam, populationLabel } from "../../libs/selection";
import { cancelAiRun, getAiRun, getLatestPopulationAiRun, getPopulationPhotoCounts, retryAiRun, startAiProposal, startAiScoring } from "../../services/serverCalls";
import NotFoundPage from "../notFound/NotFoundPage.jsx";

const PROGRESS_KINDS = { propose: ["queued", "running", "waiting_for_ai", "paused_cap", "awaiting_approval", "approved", "failed"] };
const showsProgress = (run) => run.kind === "score" || (PROGRESS_KINDS[run.kind] ?? []).includes(run.status);

// /app/projects/:projectId/populations/:populationId/ai
// Start the AI on a population, follow it, and approve the traits it proposes. The run lives on the server: on a
// reload the page asks for the population's latest run and carries on from there.
export default function AiPopulationPage() {
  const { populationId } = useParams();
  if (!isIdParam(populationId)) return <NotFoundPage inApp />;
  return <AiPopulation populationId={Number(populationId)} />;
}

function AiPopulation({ populationId }) {
  const { projectId } = useParams();
  const location = useLocation();
  const { activeUser } = useAuth();
  const userId = activeUser?.userId;
  const { status: connection } = useConnectivity();
  useDocumentTitle("Group with AI");

  const overview = useProjectOverview({ userId, projectId });
  const projectTraits = useProjectTraits({ userId, projectId });
  const ai = useAiStatus();

  const [latest, setLatest] = useState({ phase: "loading", run: null });
  const [seed, setSeed] = useState(null);
  const [checking, setChecking] = useState(false);
  const [email, setEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: "", where: "" });
  const [consentOpen, setConsentOpen] = useState(false);
  // The person's edits to a proposal, kept here by run id so Back and "Check the traits" again do not lose them.
  const [drafts, setDrafts] = useState({});
  const rootRef = useRef(null);
  const wantFocus = useRef(null);
  const screenRef = useRef("");
  const pending = useRef(null);
  const busyRef = useRef(false);

  const line = overview.lines.find((l) => (l.populations ?? []).some((p) => p.id === populationId));
  const population = line?.populations.find((p) => p.id === populationId);
  const linesPath = `/app/projects/${encodeURIComponent(projectId)}/lines`;
  const backTo = location.state?.from ?? linesPath;
  const projectName = overview.headers?.project_name;

  const loadLatest = useCallback(async () => {
    try {
      const run = await getLatestPopulationAiRun(userId, projectId, populationId);
      setSeed(run);
      setLatest({ phase: "ready", run });
      return run;
    } catch (err) {
      const status = err?.response?.status;
      setLatest({ phase: status === 403 || status === 404 ? "gone" : "error", run: null });
      return null;
    }
  }, [userId, projectId, populationId]);

  useEffect(() => {
    setLatest({ phase: "loading", run: null });
    loadLatest();
  }, [loadLatest]);

  // Plants with photos, for the start card. If this fails the card keeps its general wording.
  const [withPhotos, setWithPhotos] = useState(null);
  useEffect(() => {
    let live = true;
    setWithPhotos(null);
    getPopulationPhotoCounts(userId, projectId, populationId)
      .then((c) => live && setWithPhotos(Number.isInteger(c?.withPhotos) ? c.withPhotos : null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [userId, projectId, populationId]);

  const { run, error: pollError } = usePopulationAiRun({ userId, projectId, seed });

  // A result looked at here is not news on Home any more. A run that is going again will be.
  const runId = run?.id;
  const runStatus = run?.status;
  useEffect(() => {
    if (!runId) return;
    if (["done", "done_with_errors", "failed"].includes(runStatus)) markSeen(runId);
    else if (isActiveStatus(runStatus)) unmarkSeen(runId);
  }, [runId, runStatus]);

  // The person just approved: the propose run is "approved" for a moment before the score run is the latest.
  const approvedId = run?.kind === "propose" && run.status === "approved" ? run.id : null;
  useEffect(() => {
    if (approvedId) loadLatest();
  }, [approvedId, loadLatest]);

  // The approval screen's email tick starts from what the person chose when they started this run (also after a
  // reload); they can still change it there.
  const waitingId = run?.status === "awaiting_approval" ? run.id : null;
  const choseEmail = run?.notifyByEmail;
  useEffect(() => {
    if (waitingId && typeof choseEmail === "boolean") setEmail(choseEmail);
  }, [waitingId, choseEmail]);

  // Leaving approval when the run is no longer waiting for it.
  useEffect(() => {
    if (run?.status !== "awaiting_approval") setChecking(false);
  }, [run?.status]);

  // After a screen change the person caused, the new card's heading takes focus.
  const screen = run ? `${run.id}:${run.status}:${checking}` : `start:${latest.phase}`;
  useEffect(() => {
    // wantFocus holds the screen the person was on when they acted; focus moves once a different screen is showing.
    if (wantFocus.current === null || wantFocus.current === screen) return;
    const heading = rootRef.current?.querySelector("[data-ai-heading]");
    if (heading) {
      wantFocus.current = null;
      heading.focus();
    }
  }, [screen]);
  screenRef.current = screen;
  const changeScreen = () => {
    wantFocus.current = screenRef.current;
  };

  const takenNames = useMemo(() => projectTraits.traits.map((t) => t.name), [projectTraits.traits]);

  // Run an action that needs the person's consent; when the server (or our status) says it is missing, open the
  // notice first and carry on after they agree.
  const askConsent = (action) => {
    pending.current = action;
    setConsentOpen(true);
  };

  // Common answer to a failed call. Returns true when the error was handled by changing what is on screen.
  const handleError = (err, action, where) => {
    const code = err?.response?.data?.code;
    if (code === "ai_consent_required") {
      ai.refetch();
      askConsent(action);
      return;
    }
    if (code === "consent_version") {
      ai.refetch().then(() => askConsent(action));
      return;
    }
    if (code === "run_active" || code === "not_awaiting_approval") loadLatest();
    setMessage({ text: startErrorCopy(err), where });
  };

  const guarded = async (where, fn, action) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage({ text: "", where: "" });
    try {
      await fn();
    } catch (err) {
      handleError(err, action, where);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const plan = scorePlan({ withPhotos, dailyLimit: ai.status?.dailyLimit, usedToday: ai.status?.usedToday });
  const goBack = () => {
    changeScreen();
    setChecking(false);
  };

  const start = (consented = false) => {
    if (!consented && !ai.consent) {
      askConsent(() => start(true));
      return Promise.resolve();
    }
    return guarded(
      "start",
      async () => {
        const created = await startAiProposal(userId, projectId, populationId, { notifyByEmail: email });
        changeScreen();
        setChecking(false);
        setSeed(created);
      },
      () => start(true)
    );
  };

  const stop = () =>
    guarded("run", async () => {
      await cancelAiRun(userId, projectId, run.id);
      const fresh = await getAiRun(userId, projectId, run.id);
      changeScreen();
      setSeed(fresh);
    });

  const retry = () =>
    guarded("run", async () => {
      try {
        const next = await retryAiRun(userId, projectId, run.id);
        changeScreen();
        setSeed(next);
      } catch (err) {
        // A proposal with nothing to retry is started again from the top.
        if (run.kind === "propose" && err?.response?.data?.code === "nothing_to_retry") {
          const next = await startAiProposal(userId, projectId, populationId, { notifyByEmail: false });
          changeScreen();
          setSeed(next);
        }
        else throw err;
      }
    }, () => retry());

  const carryOn = () =>
    guarded(
      "run",
      async () => {
        const next = await startAiScoring(userId, projectId, populationId, { traitIds: run.traitIds ?? [], notifyByEmail: false });
        changeScreen();
        setSeed(next);
      },
      () => carryOn()
    );

  const onApproved = (scoreRun) => {
    changeScreen();
    setChecking(false);
    if (scoreRun) setSeed(scoreRun);
    else loadLatest();
  };

  const onStale = (text) => {
    changeScreen();
    setChecking(false);
    setMessage({ text: text ?? "", where: "run" });
    loadLatest();
  };

  // ---- what is on screen ----
  const checkingNow = Boolean(run && run.kind === "propose" && run.status === "awaiting_approval" && checking);
  const header = (
    <Box sx={{ display: "grid", gap: 1, mb: 2 }}>
      <Breadcrumbs aria-label="Breadcrumb" sx={{ display: { xs: "none", sm: "block" } }}>
        <Typography component={RouterLink} to="/app/projects" color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>Projects</Typography>
        <Typography component={RouterLink} to={linesPath} color="text.secondary" variant="body2" sx={{ textDecoration: "none" }}>{projectName ?? "Project"}</Typography>
        <Typography variant="body2" color="text.primary">Group with AI</Typography>
      </Breadcrumbs>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
        <Button
          {...(checkingNow ? { onClick: goBack } : { component: RouterLink, to: backTo })}
          aria-label={checkingNow ? "Back" : "Back to Lines"}
          sx={{ minWidth: 44, minHeight: 44, display: { xs: "inline-flex", sm: "none" } }}
        >
          <ArrowBackIcon />
        </Button>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h5" component="h1" sx={{ fontWeight: 700 }}>Group with AI</Typography>
          {population && <Typography color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{populationLabel(population, line)}</Typography>}
        </Box>
      </Box>
    </Box>
  );

  if (overview.status === "error" || latest.phase === "gone" || (overview.status === "ready" && !population)) return <NotFoundPage inApp />;

  let body;
  if (overview.status === "loading" || latest.phase === "loading" || ai.phase === "loading") {
    body = (
      <Box aria-busy="true" sx={{ display: "grid", gap: 2 }}>
        <Skeleton variant="rounded" height={48} />
        <Skeleton variant="rounded" height={220} />
      </Box>
    );
  } else if (ai.phase === "error") {
    body = (
      <Alert severity="error" action={<Button color="inherit" onClick={ai.refetch} sx={{ minHeight: 44 }}>Try again</Button>}>{AI_LOAD_FAILED}</Alert>
    );
  } else if (!ai.enabled) {
    body = <Alert severity="info">{AI_NOT_AVAILABLE}</Alert>;
  } else if (latest.phase === "error") {
    body = (
      <Alert severity="error" action={<Button color="inherit" onClick={loadLatest} sx={{ minHeight: 44 }}>Try again</Button>}>
        Could not load the AI’s progress for this population. Check your connection and try again.
      </Alert>
    );
  } else if (checkingNow) {
    body = (
      <AiTraitApproval
        key={run.id}
        run={run}
        userId={userId}
        projectId={projectId}
        projectName={projectName}
        takenNames={takenNames}
        email={email}
        onEmailChange={setEmail}
        onApproved={onApproved}
        onStale={onStale}
        draft={drafts[run.id] ?? null}
        onDraft={(d) => setDrafts((all) => ({ ...all, [run.id]: d }))}
        plan={plan}
        onConsent={() => {
          ai.refetch();
          askConsent(() => {});
        }}
        onBack={goBack}
      />
    );
  } else if (run && showsProgress(run)) {
    body = (
      <Box sx={{ display: "grid", gap: 2 }}>
        {message.where === "run" && message.text && <Alert severity="warning" role="alert">{message.text}</Alert>}
        {pollError === "gone" && <Alert severity="warning">The AI’s work on this population could not be found any more. <Button onClick={loadLatest} sx={{ minHeight: 44 }}>Look again</Button></Alert>}
        {pollError === "denied" && <Alert severity="warning">You no longer have access to this run. Sign in again, then reload this page.</Alert>}
        {pollError === "failed" && <Typography variant="body2" color="text.secondary" role="status">Could not refresh just now. Trying again.</Typography>}
        <AiRunProgress
          run={run}
          dailyLimit={Number(ai.status?.dailyLimit) || 0}
          offline={connection === "offline"}
          busy={busy}
          onStop={stop}
          onRetry={retry}
          onCarryOn={carryOn}
          linesTo={linesPath}
          groupsTo={groupsPath(projectId, populationId)}
          onCheckTraits={() => {
            changeScreen();
            setChecking(true);
          }}
        />
      </Box>
    );
  } else {
    body = (
      <AiStartCard
        populationName={population?.name}
        plantCount={population?.plantCount ?? 0}
        withPhotos={withPhotos}
        status={ai.status}
        email={email}
        onEmail={setEmail}
        onStart={() => start()}
        busy={busy}
        error={message.where === "start" ? message.text : ""}
        note={run?.kind === "propose" && run.status === "cancelled" ? "You stopped it. Nothing was added to your project. You can start again any time." : ""}
      />
    );
  }

  return (
    <Box ref={rootRef} sx={{ minWidth: 0, maxWidth: 720 }}>
      {header}
      {body}
      <AiConsentSheet
        open={consentOpen}
        status={ai.status}
        onAgree={() => ai.setConsent(true)}
        onAgreed={() => {
          setConsentOpen(false);
          const next = pending.current;
          pending.current = null;
          next?.();
        }}
        onClose={() => {
          setConsentOpen(false);
          pending.current = null;
        }}
      />
    </Box>
  );
}
