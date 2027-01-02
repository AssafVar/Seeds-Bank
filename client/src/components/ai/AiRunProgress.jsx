import React, { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { visuallyHidden } from "@mui/utils";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";
import AccessTimeOutlinedIcon from "@mui/icons-material/AccessTimeOutlined";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import CheckIcon from "@mui/icons-material/Check";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import PauseCircleOutlineIcon from "@mui/icons-material/PauseCircleOutline";
import RefreshIcon from "@mui/icons-material/Refresh";
import StopCircleOutlinedIcon from "@mui/icons-material/StopCircleOutlined";
import { durationLabel, isActiveStatus, plantsWord, runErrorCopy, traitsWord, whenLabel } from "../../libs/aiPopulation";
import { focusRing } from "../../styles/offlineStyle";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const STEPS = ["Find traits", "You approve", "Score plants", "Groups"];

// Which of the four steps a run is on (1 to 4).
export function phaseOf(run) {
  if (run.kind === "propose") return run.status === "awaiting_approval" ? 2 : run.status === "approved" ? 3 : 1;
  return run.status === "done" || run.status === "done_with_errors" ? 4 : 3;
}

export function Tracker({ phase }) {
  return (
    <Box component="ol" aria-label="Steps" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 0.5 }}>
      {STEPS.map((label, i) => {
        const n = i + 1;
        const current = phase === n;
        const done = phase > n;
        return (
          <Box
            component="li"
            key={label}
            aria-current={current ? "step" : undefined}
            sx={{ display: "grid", justifyItems: "center", gap: 0.5, textAlign: "center", fontSize: "0.75rem", color: current ? "text.primary" : "text.secondary", fontWeight: current ? 700 : 400 }}
          >
            <Box
              aria-hidden="true"
              sx={{
                width: 28,
                height: 28,
                borderRadius: "50%",
                display: "grid",
                placeItems: "center",
                border: 1,
                borderColor: current || done ? "primary.main" : "divider",
                bgcolor: done ? "primary.main" : "transparent",
                color: done ? "primary.contrastText" : "inherit",
              }}
            >
              {done ? <CheckIcon sx={{ fontSize: 16 }} /> : n}
            </Box>
            {label}
            {done && <Box component="span" sx={visuallyHidden}>, done</Box>}
          </Box>
        );
      })}
    </Box>
  );
}

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const processed = (run) => (run.done ?? 0) + (run.skipped ?? 0);

function Bar({ run, label, indeterminate }) {
  const total = run.total ?? 0;
  const value = Math.min(total, processed(run) + (run.failed ?? 0));
  return (
    <Box sx={{ display: "grid", gap: 0.75 }}>
      {indeterminate || total === 0 ? (
        <LinearProgress aria-label={label} sx={{ height: 8, borderRadius: 4 }} />
      ) : (
        <LinearProgress variant="determinate" value={(value / total) * 100} aria-label={label} sx={{ height: 8, borderRadius: 4 }} />
      )}
      {total > 0 && !indeterminate && (
        <Typography variant="body2" sx={{ fontWeight: 700 }}>{processed(run)} of {plantsWord(total)}</Typography>
      )}
    </Box>
  );
}

// The status words for one run: title, icon, text, bar. Copy is fixed client text built from the run's numbers
// and codes; nothing the AI said is shown here.
function describe(run, { dailyLimit }) {
  const total = run.total ?? 0;
  const left = durationLabel(run.estimatedMinutes);
  const ahead = run.queuedAhead ?? 0;
  const common = {
    waiting_for_ai: { title: "Waiting for the AI", Icon: AccessTimeOutlinedIcon, text: "The AI on our server is not answering. We keep trying and carry on by ourselves. Nothing is lost.", bar: true },
    paused_cap: {
      title: "Paused for today",
      Icon: PauseCircleOutlineIcon,
      text: `The daily limit${dailyLimit ? ` of ${plantsWord(dailyLimit)}` : ""} is used up. It carries on by itself ${whenLabel(run.pausedUntil) ?? "tomorrow"}.`,
      bar: true,
    },
  };
  if (common[run.status]) return common[run.status];

  if (run.kind === "propose") {
    switch (run.status) {
      case "queued":
        return {
          title: "Waiting in the queue",
          Icon: AccessTimeOutlinedIcon,
          text: `${ahead > 0 ? `${ahead} ahead of you.` : "You are next."}${left ? ` The AI starts on your plants in ${left}.` : ""}`,
          indeterminate: true,
        };
      case "running":
        return { title: "Looking for traits", Icon: AutoAwesomeOutlinedIcon, text: `The AI is looking at ${total ? `${total} of your plants` : "a sample of your plants"}.${left ? ` ${cap(left)} left.` : ""}`, bar: true };
      case "approved":
        return { title: "Starting to score", Icon: AutoAwesomeOutlinedIcon, text: "Your traits were added. Scoring is about to start.", indeterminate: true };
      case "failed":
        return { title: "Stopped with a problem", Icon: ErrorOutlineIcon, text: `${runErrorCopy(run.errorCode)} Nothing was added to your project.`, error: true, retry: true };
      default:
        return null;
    }
  }

  const scored = processed(run);
  const failed = run.failed ?? 0;
  switch (run.status) {
    case "queued":
    case "running": {
      const fresh = scored + failed === 0;
      return {
        title: fresh ? "Scoring has started" : "Scoring plants",
        Icon: AutoAwesomeOutlinedIcon,
        text: `${fresh ? `The AI scores the ${plantsWord(total)} that have photos.` : ""}${run.status === "queued" && ahead > 0 ? ` ${ahead} ahead of you.` : ""}${left ? ` ${cap(left)} left.` : ""}`.trim() || "The AI is scoring your plants.",
        bar: true,
        queue: true,
      };
    }
    case "failed":
      return { title: "Stopped with a problem", Icon: ErrorOutlineIcon, text: `${scored} of ${plantsWord(total)} are scored. ${runErrorCopy(run.errorCode)} Nothing wrong was saved.`, bar: true, error: true, retry: true };
    case "cancelled":
      return { title: "Stopped", Icon: StopCircleOutlinedIcon, text: `You stopped it. ${scored} of ${plantsWord(total)} were scored and keep their suggestions.`, bar: true, carryOn: true };
    case "done_with_errors":
      return {
        title: "Scoring is done, with gaps",
        Icon: ErrorOutlineIcon,
        text: `${scored} of ${plantsWord(total)} have suggestions. ${plantsWord(failed)} could not be checked. Nothing wrong was saved.`,
        bar: true,
        retry: true,
        groups: true,
      };
    case "done":
      return { title: "All plants scored", Icon: CheckCircleOutlineIcon, text: `${scored} of ${plantsWord(total)} have suggestions. They stay “not confirmed” until you accept them.`, bar: true, groups: true };
    default:
      return null;
  }
}

// One card for a population run that is not waiting for the person's approval: the four steps, what is
// happening now, and the buttons that make sense (Stop, Try again, Carry on). `onCheckTraits` is for the propose
// run that is waiting for approval.
//   offline   true while this phone has no signal (the run keeps going on the server)
export default function AiRunProgress({ run, dailyLimit, offline, busy, linesTo, groupsTo, onStop, onRetry, onCarryOn, onCheckTraits }) {
  const [askStop, setAskStop] = useState(false);
  const active = isActiveStatus(run.status);
  const phase = phaseOf(run);
  const waitingApproval = run.kind === "propose" && run.status === "awaiting_approval";
  const found = Array.isArray(run.proposal?.traits) ? run.proposal.traits.length : 0;
  const d = waitingApproval
    ? { title: `The AI found ${traitsWord(found)}`, Icon: AutoAwesomeOutlinedIcon, text: `${found === 1 ? "Check it" : "Check them"} before scoring starts. Nothing is added to your project until you approve.` }
    : describe(run, { dailyLimit });
  if (!d) return null;
  const { Icon } = d;
  const toQueue = run.kind === "score" ? Math.max(0, (run.total ?? 0) - processed(run) - (run.failed ?? 0) - (run.waiting ?? 0)) : 0;
  const stopText =
    run.kind === "propose"
      ? "Nothing has been added to your project yet. You can start again any time."
      : "Plants that are already scored keep their suggestions. You can carry on with the rest later.";

  return (
    <Box component="section" aria-labelledby="ai-run-title" sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2, display: "grid", gap: 2, bgcolor: "background.paper" }}>
      <Tracker phase={phase} />
      <Box sx={{ display: "flex", gap: 1.5, alignItems: "flex-start" }}>
        <Icon aria-hidden="true" color={d.error ? "error" : "action"} sx={{ mt: 0.25 }} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id="ai-run-title" data-ai-heading tabIndex={-1} variant="h6" component="h2" sx={{ fontWeight: 700 }}>{d.title}</Typography>
          <Typography color="text.secondary" role="status">{d.text}</Typography>
        </Box>
      </Box>

      {(d.bar || d.indeterminate) && <Bar run={run} label={d.title} indeterminate={d.indeterminate} />}

      {d.queue && (run.waiting ?? 0) > 0 && (
        <Alert severity="info" icon={<AccessTimeOutlinedIcon />}>
          <Typography sx={{ fontWeight: 700 }}>{toQueue} in the queue, {run.waiting} waiting to join the queue</Typography>
          <Typography variant="body2">Big populations join the queue in parts. The rest join by themselves as room frees up. You do not need to do anything.</Typography>
        </Alert>
      )}
      {run.status === "paused_cap" && run.kind === "score" && (
        <Alert severity="info">
          {Math.max(0, (run.total ?? 0) - processed(run) - (run.failed ?? 0))} plants are left. Nothing is lost if you close the app.
        </Alert>
      )}
      {active && offline && (
        <Typography variant="body2" sx={{ display: "flex", gap: 0.75, alignItems: "flex-start" }}>
          <CloudOffOutlinedIcon sx={{ fontSize: 18 }} aria-hidden="true" />
          You are offline. The AI keeps going on our server.
        </Typography>
      )}
      {active && <Typography variant="body2" color="text.secondary">You can close the app or leave this page. It keeps going on our server.</Typography>}

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        {waitingApproval && (
          <Button variant="contained" onClick={onCheckTraits} sx={{ minHeight: 44, ...focusRing }}>Check the traits</Button>
        )}
        {d.retry && (
          <NeedsSignalButton variant="contained" startIcon={<RefreshIcon />} onClick={onRetry} disabled={busy} sx={{ minHeight: 44, ...focusRing }}>
            Try again
          </NeedsSignalButton>
        )}
        {d.carryOn && (
          <NeedsSignalButton variant="contained" onClick={onCarryOn} disabled={busy} sx={{ minHeight: 44, ...focusRing }}>
            Carry on with the rest
          </NeedsSignalButton>
        )}
        {d.groups && (
          <Button variant="contained" component={RouterLink} to={groupsTo} sx={{ minHeight: 44, ...focusRing }}>See the groups</Button>
        )}
        {run.kind === "score" && !d.groups && processed(run) > 0 && (
          <Button variant="outlined" component={RouterLink} to={groupsTo} sx={{ minHeight: 44, ...focusRing }}>See groups so far</Button>
        )}
        {d.groups && (
          <Button variant="outlined" component={RouterLink} to={linesTo} sx={{ minHeight: 44, ...focusRing }}>Check the plants</Button>
        )}
        {active && (
          <Button variant="outlined" startIcon={<StopCircleOutlinedIcon />} onClick={() => setAskStop(true)} disabled={busy} sx={{ minHeight: 44, ...focusRing }}>
            Stop
          </Button>
        )}
      </Box>

      <Dialog open={askStop} onClose={() => setAskStop(false)} aria-labelledby="ai-stop-title" aria-describedby="ai-stop-text">
        <DialogTitle id="ai-stop-title">Stop the AI?</DialogTitle>
        <DialogContent>
          <DialogContentText id="ai-stop-text">{stopText}</DialogContentText>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setAskStop(false)} sx={{ minHeight: 44 }}>Keep going</Button>
          <Button
            variant="contained"
            onClick={() => {
              setAskStop(false);
              onStop();
            }}
            sx={{ minHeight: 44 }}
          >
            Stop
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
