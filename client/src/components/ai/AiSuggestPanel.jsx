import React, { useEffect, useRef } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";
import AutoAwesomeOutlinedIcon from "@mui/icons-material/AutoAwesomeOutlined";
import CloudOffOutlinedIcon from "@mui/icons-material/CloudOffOutlined";
import AddAPhotoOutlinedIcon from "@mui/icons-material/AddAPhotoOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import useConnectivity from "../../hooks/useConnectivity";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";
import { isActiveRun } from "../../libs/aiRunStore";
import { AI_LOAD_FAILED } from "../../libs/aiNotice";
import {
  CLOSE_NOTE,
  HINT_AGAIN,
  HINT_CONSENT,
  HINT_IDLE,
  HINT_NO_PHOTOS,
  HINT_UNAVAILABLE,
  OFFLINE_RUN_NOTE,
  QUEUE_FULL,
  START_FAILED,
  SUGGEST_AGAIN_LABEL,
  SUGGEST_LABEL,
  formatReset,
  minutesText,
} from "../../libs/aiPlant";
import { focusRing } from "../../styles/offlineStyle";
import AiConsentSheet from "./AiConsentSheet.jsx";
import { usePlantAi } from "./PlantAiProvider.jsx";

const btn = { minHeight: 44, ...focusRing };

// The "Suggest from photos" button and the state of the plant's AI run, above the trait list in the plant sheet.
export default function AiSuggestPanel() {
  const ai = usePlantAi();
  const { status: connection } = useConnectivity();
  const noticeRef = useRef(null);
  const focusReq = ai?.focusReq;
  const clearFocus = ai?.clearFocus;
  // After Suggest the cursor goes to the status notice, so the result of the tap is read out.
  useEffect(() => {
    if (focusReq?.kind === "panel" && noticeRef.current) {
      noticeRef.current.focus();
      clearFocus();
    }
  });
  if (!ai) return null;
  const { status, run, phase } = ai;
  const offline = connection === "offline";

  // The server has AI off, or the account state is unknown: no control at all when off.
  if (status.phase === "loading" || phase === "loading") return <LinearProgress aria-label="Checking AI help" />;
  if (status.phase === "error") {
    return (
      <Typography variant="body2" color="text.secondary" role="status">
        {AI_LOAD_FAILED}
      </Typography>
    );
  }
  if (!status.enabled) return null;

  const active = run && isActiveRun(run.status);
  const finished = run && (run.status === "done" || run.status === "done_with_errors");
  const failed = run && run.status === "failed";
  const unreachable = status.status?.reachable === false;
  const hasResults = ai.hasResults || ai.waitingCount > 0;

  let hint = HINT_IDLE;
  if (!status.consent) hint = HINT_CONSENT;
  if (ai.noPhotos) hint = HINT_NO_PHOTOS;
  else if (ai.startError === "unavailable" || (unreachable && !active)) hint = HINT_UNAVAILABLE;
  else if (hasResults) hint = HINT_AGAIN;
  const blocked = Boolean(active) || ai.starting || ai.noPhotos || ai.startError === "unavailable" || (unreachable && !active);
  const label = active ? "Suggestions on the way" : hasResults || nothingOrFailed(ai, finished, failed) ? SUGGEST_AGAIN_LABEL : SUGGEST_LABEL;

  const notice = (severity, title, body, action) => (
    <Alert ref={noticeRef} tabIndex={-1} severity={severity} icon={false} role="status" sx={{ alignItems: "flex-start", outline: "none", "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}>
      <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
      {body}
      {action}
    </Alert>
  );

  let state = null;
  if (run?.status === "queued") {
    const ahead = run.queuedAhead ?? 0;
    state = notice(
      "info",
      ahead > 0 ? `In the queue: ${ahead} ahead of this plant` : "In the queue: next in line",
      <>
        {run.estimatedMinutes ? <Typography variant="body2">Usually ready in about {run.estimatedMinutes === 1 ? "1 minute" : `${run.estimatedMinutes} minutes`}.</Typography> : null}
        <LinearProgress aria-label="Waiting in the queue" sx={{ my: 1 }} />
        <Typography variant="body2" color="text.secondary">
          {CLOSE_NOTE}
        </Typography>
      </>,
      <StopButton onClick={ai.stop} />
    );
  } else if (run?.status === "running") {
    const total = run.total || 1;
    const share = Math.min(100, Math.round(((run.done ?? 0) / total) * 100));
    state = notice(
      "info",
      "Looking at the photos",
      <>
        {run.estimatedMinutes ? <Typography variant="body2">{minutesText(run.estimatedMinutes)}</Typography> : <Typography variant="body2">This takes a few minutes.</Typography>}
        <LinearProgress aria-label="Checking photos" {...(share > 0 ? { variant: "determinate", value: share } : {})} sx={{ my: 1 }} />
        {offline && (
          <Typography variant="body2" sx={{ display: "flex", gap: 0.75, alignItems: "flex-start", mb: 0.5 }}>
            <CloudOffOutlinedIcon fontSize="small" aria-hidden="true" />
            {OFFLINE_RUN_NOTE}
          </Typography>
        )}
        <Typography variant="body2" color="text.secondary">
          {CLOSE_NOTE}
        </Typography>
      </>,
      <StopButton onClick={ai.stop} />
    );
  } else if (run?.status === "waiting_for_ai") {
    state = notice(
      "warning",
      "The AI is not answering",
      <Typography variant="body2">It keeps trying on our server. Your other work is not affected. {CLOSE_NOTE}</Typography>,
      <StopButton onClick={ai.stop} />
    );
  } else if (run?.status === "paused_cap") {
    const when = formatReset(status.status?.resetsAt ?? run.pausedUntil);
    state = notice(
      "warning",
      "Today’s limit is reached",
      <>
        <Typography variant="body2">
          The AI has checked {status.status?.usedToday ?? "many"} plants today. This plant is waiting and will be checked {when || "tomorrow"}.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Scoring traits by hand works as usual.
        </Typography>
      </>,
      <StopButton onClick={ai.stop} />
    );
  } else if (failed || (run?.status === "done_with_errors" && ai.nothingJudged)) {
    state = notice(
      "error",
      "The AI could not check this plant",
      <Typography variant="body2">Nothing was saved and it does not count towards today’s limit.</Typography>,
      <NeedsSignalButton variant="contained" caption={false} disabled={ai.starting} onClick={ai.tryAgain} sx={{ ...btn, mt: 1 }}>
        Try again
      </NeedsSignalButton>
    );
  } else if (ai.nothingJudged) {
    state = notice("info", "The AI could not judge any trait", <Typography variant="body2">Nothing was saved. Try adding clearer photos of the fruit and a leaf, or score the traits yourself.</Typography>);
  } else if (ai.startError === "unavailable" || (unreachable && !active)) {
    state = notice(
      "error",
      "The AI is not answering",
      <Typography variant="body2">Try again in a few minutes. Your other work is not affected.</Typography>,
      <NeedsSignalButton variant="outlined" caption={false} onClick={ai.checkAgain} sx={{ ...btn, mt: 1 }}>
        Check again
      </NeedsSignalButton>
    );
  } else if (ai.startError === "queue_full") {
    state = <Alert severity="warning" role="alert">{QUEUE_FULL}</Alert>;
  } else if (ai.startError === "failed") {
    state = <Alert severity="error" role="alert">{START_FAILED}</Alert>;
  }

  return (
    <Box sx={{ display: "grid", gap: 1.5 }}>
      <Box sx={{ display: "grid", gap: 0.5, justifyItems: "start" }}>
        <NeedsSignalButton
          variant={blocked ? "outlined" : "contained"}
          startIcon={<AutoAwesomeOutlinedIcon />}
          disabled={blocked}
          onClick={ai.suggest}
          sx={btn}
        >
          {label}
        </NeedsSignalButton>
        {!blocked || ai.noPhotos || unreachable ? (
          <Typography variant="body2" color="text.secondary">
            {hint}
          </Typography>
        ) : null}
        {ai.noPhotos && (
          <Button startIcon={<AddAPhotoOutlinedIcon />} onClick={() => focusAddPhoto(ai.plant.tag)} sx={btn}>
            Add a photo
          </Button>
        )}
      </Box>
      {state}
      {hasResults && (
        <Alert severity="info" icon={<InfoOutlinedIcon />} role="note">
          {ai.waitingCount > 0
            ? ai.waitingCount === 1
              ? "1 suggestion to check. It is not counted in rankings until you accept it."
              : `${ai.waitingCount} suggestions to check. They are not counted in rankings until you accept them.`
            : "All suggestions checked. Only values you accepted or set are counted."}
        </Alert>
      )}
      <AiConsentSheet open={ai.consentOpen} status={status.status} onAgree={() => status.setConsent(true)} onAgreed={ai.consentAgreed} onClose={ai.closeConsent} />
    </Box>
  );
}

// The photo strip above has the real add control: bring the person to it.
function focusAddPhoto(tag) {
  const el = [...document.querySelectorAll("[aria-label]")].find((n) => n.getAttribute("aria-label") === `Add photo to ${tag}`);
  el?.scrollIntoView?.({ block: "center" });
  el?.focus?.();
}

const nothingOrFailed = (ai, finished, failed) => Boolean(finished || failed || ai.nothingJudged);

function StopButton({ onClick }) {
  return (
    <NeedsSignalButton variant="outlined" caption={false} onClick={onClick} sx={{ ...btn, mt: 1 }}>
      Cancel
    </NeedsSignalButton>
  );
}
