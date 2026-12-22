import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import InputAdornment from "@mui/material/InputAdornment";
import LinearProgress from "@mui/material/LinearProgress";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import PhotoCameraOutlinedIcon from "@mui/icons-material/PhotoCameraOutlined";
import SkipNextIcon from "@mui/icons-material/SkipNext";
import LeaderboardOutlinedIcon from "@mui/icons-material/LeaderboardOutlined";
import UndoIcon from "@mui/icons-material/Undo";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import SmartphoneOutlinedIcon from "@mui/icons-material/SmartphoneOutlined";
import { deleteObservation } from "../../services/serverCalls";
import {
  NOTE_LIMIT,
  TEXT_VALUE_LIMIT,
  formatObservationValue,
  formatObservedOn,
  localToday,
  observationFailure,
  sortedOptions,
  validateDraft,
  valueHint,
} from "../../libs/observations";
import { latestFor, plural, sessionCounts } from "../../libs/scoring";
import { selectPath } from "../../libs/selection";
import { newPhotoId } from "../../libs/photos";
import useScorePhotos from "../../hooks/useScorePhotos";
import useInstall from "../../hooks/useInstall";
import useOfflineData from "../../hooks/useOfflineData";
import useNeedsSignalAction from "../../hooks/useNeedsSignalAction";
import { saveObservation, tapTime } from "../../libs/saveObservation";
import { OfflineStorageFullError } from "../../libs/offlineStorage";
import PopulationMenu from "../selection/PopulationMenu.jsx";
import PhotoUploadChip from "../photos/PhotoUploadChip.jsx";
import StatusSlot from "../offline/StatusSlot.jsx";
import StorageFullAlert from "../offline/StorageFullAlert.jsx";
import ClashNotice from "../offline/ClashNotice.jsx";
import ScorePhotoBlock from "../photos/ScorePhotoBlock.jsx";

const STRIP_MAX = 30;
const EMPTY_DRAFT = { value: "", note: "", showNote: false, error: "", noteError: "", general: "", retry: false, busy: false, storageFull: false };

// Online, a value that is still unsent after this long gets the "On this phone" marker.
const MARKER_AFTER_MS = 2000;

// One saved value for the current plant. A value still waiting to be sent carries a
// small "On this phone" label (offline at once, online only if it is slow to go).
function SavedChip({ entry, traitName, showMarker, disabled, onRemove, needsSignal }) {
  const marker = entry.queued && showMarker;
  return (
    <Box
      role={marker ? "group" : undefined}
      aria-label={marker ? `${traitName} ${entry.text}, saved on this phone, not yet sent` : undefined}
      sx={{ display: "inline-flex", alignItems: "center", pl: 1.5, border: 1, borderColor: "divider", borderRadius: 5, minHeight: 44, maxWidth: "100%" }}
    >
      <CheckIcon fontSize="small" color="primary" />
      <Typography component="span" sx={{ mx: 0.75, overflowWrap: "anywhere" }}>{entry.text}</Typography>
      {marker && (
        <Typography component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, mr: 0.5, color: "text.secondary", fontSize: 12, whiteSpace: "nowrap" }}>
          <SmartphoneOutlinedIcon aria-hidden="true" sx={{ fontSize: 14 }} />
          On this phone
        </Typography>
      )}
      <IconButton
        aria-label={`Remove ${entry.text}`}
        aria-disabled={needsSignal ? "true" : undefined}
        onClick={onRemove}
        disabled={disabled}
        sx={{ width: 44, height: 44, ...(needsSignal ? { opacity: 0.6 } : null) }}
      >
        <CloseIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

const hiddenSx = { position: "absolute", width: "1px", height: "1px", overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

// The one-tap value buttons for scale, category and yes/no: big targets for the field.
function ValueChoices({ trait, plantTag, value, disabled, onPick }) {
  const options = trait.type === "boolean" ? [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] : sortedOptions(trait);
  const scale = trait.type === "scale";
  return (
    <Box
      role="group"
      aria-label={`${trait.name} for ${plantTag}`}
      sx={scale
        ? { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(56px, 1fr))", gap: 1 }
        : { display: "grid", gridTemplateColumns: trait.type === "boolean" ? "1fr 1fr" : "repeat(auto-fit, minmax(140px, 1fr))", gap: 1 }}
    >
      {options.map((o, i) => {
        const selected = value === String(o.id);
        return (
          <ButtonBase
            key={o.id}
            disabled={disabled}
            aria-pressed={selected}
            aria-label={scale ? `${i + 1}, ${o.label}` : undefined}
            onClick={() => onPick(String(o.id))}
            sx={{
              minHeight: scale ? 72 : 64,
              px: scale ? 0.25 : 1,
              borderRadius: 2,
              border: 2,
              borderColor: selected ? "primary.main" : "divider",
              bgcolor: selected ? "primary.main" : "background.paper",
              color: selected ? "primary.contrastText" : "text.primary",
              flexDirection: "column",
              gap: 0.25,
              textAlign: "center",
              overflowWrap: "anywhere",
              "&.Mui-disabled": { opacity: 0.6 },
            }}
          >
            {scale ? (
              <>
                <Typography component="span" sx={{ fontWeight: 800, fontSize: "1.375rem", lineHeight: 1.1, color: "inherit" }}>{i + 1}</Typography>
                <Typography component="span" sx={{ fontSize: "0.75rem", lineHeight: 1.2, color: "inherit" }}>{o.label}</Typography>
              </>
            ) : (
              <Typography component="span" sx={{ fontWeight: 700, fontSize: "1.0625rem", color: "inherit" }}>{o.label}</Typography>
            )}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

function Strip({ order, current, createdIds, skippedIds, onGo }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current?.querySelector("[aria-current]");
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest", inline: "center" });
  }, [current]);
  return (
    <Box ref={ref} role="group" aria-label="Plants in this session" sx={{ display: "flex", gap: 0.5, overflowX: "auto", py: 0.5 }}>
      {order.map((p, i) => {
        const done = createdIds.has(p.plantId);
        const skipped = !done && skippedIds.includes(p.plantId);
        return (
          <ButtonBase
            key={p.plantId}
            onClick={() => onGo(i)}
            aria-current={i === current ? "step" : undefined}
            aria-label={`${p.tag}, ${done ? "scored" : skipped ? "skipped" : "not yet"}`}
            sx={{
              flex: "none",
              minWidth: 44,
              minHeight: 44,
              borderRadius: 1.5,
              border: 2,
              borderColor: i === current ? "primary.main" : "divider",
              bgcolor: done ? "primary.main" : "background.paper",
              color: done ? "primary.contrastText" : skipped ? "text.secondary" : "text.primary",
              fontWeight: 700,
              fontSize: "0.8125rem",
            }}
          >
            {done ? <CheckIcon fontSize="small" /> : skipped ? "–" : i + 1}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

// The running session and its finished screen. Every value is saved the moment
// it is entered; nothing is held back for a final "submit".
// What the "Ranking these plants" prompt offers: populations with at least one
// plant scored in this session, most scored first. `populations`: id -> name.
export function scoredPopulations(plants, created, names = {}) {
  const scoredIds = new Set(created.map((c) => c.plantId));
  const tally = new Map();
  plants.forEach((p) => {
    if (scoredIds.has(p.plantId) && p.populationId != null) tally.set(p.populationId, (tally.get(p.populationId) ?? 0) + 1);
  });
  return [...tally.entries()].map(([id, n]) => ({ id, n, name: names[id] ?? "Population" })).sort((a, b) => b.n - a.n);
}

export default function ScoreSession({ userId, projectId, trait, plants, date, auto, capped, onExit, populationNames }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [rankAnchor, setRankAnchor] = useState(null);
  const [phase, setPhase] = useState("run");
  const [order, setOrder] = useState(plants);
  const [idx, setIdx] = useState(0);
  const [created, setCreated] = useState([]); // [{ plantId, id, text }]
  const [skipped, setSkipped] = useState([]);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [announce, setAnnounce] = useState("");
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [undo, setUndo] = useState({ confirm: false, busy: false, error: "", done: false });
  const [neutral, setNeutral] = useState(""); // a plain note that is not an error ("being sent")
  const [clash, setClash] = useState({}); // plantId -> { count } the server reported (other values that day)
  const [, setTick] = useState(0);
  const { ready, enqueue, cancel, onResult, offline, counts: queueCounts, signalSignIn } = useOfflineData();
  const { isIos } = useInstall();
  const { blockedTap } = useNeedsSignalAction("Needs signal. Nothing was changed.");
  const createdRef = useRef([]);
  const resultsRef = useRef(new Map());
  const retryRef = useRef(null); // { id, key } of a direct save whose answer did not come
  const [focusTick, setFocusTick] = useState(0);
  const busyRef = useRef(false);
  const headingRef = useRef(null);
  const inputRef = useRef(null);
  const doneRef = useRef(null);
  const listRef = useRef(null);
  const sessionId = useRef(null);
  if (sessionId.current === null) sessionId.current = newPhotoId();

  const plant = order[idx];
  const typed = trait.type === "number" || trait.type === "text";
  const quickType = !typed;
  const oneTap = quickType && auto;
  const mine = created.filter((c) => c.plantId === plant?.plantId);
  const createdIds = useMemo(() => new Set(created.map((c) => c.plantId)), [created]);
  createdRef.current = created;
  const counts = sessionCounts(plants, created, skipped);
  const queuedCount = created.filter((c) => c.queued).length;
  const waitingOnPhone = queueCounts.pending + queueCounts.sending;
  const lateEntry = (c) => offline || Date.now() - c.at >= MARKER_AFTER_MS;
  const unsentHere = mine.filter((c) => c.queued && lateEntry(c));
  const rankTargets = useMemo(() => scoredPopulations(plants, created, populationNames), [plants, created, populationNames]);
  const goSelect = (populationId) => navigate(selectPath(projectId, populationId), { state: { from: location.state?.from ?? `/app/projects/${projectId}/lines` } });
  const last = latestFor(plant ?? {}, trait.id);
  const hint = valueHint(trait);
  const photos = useScorePhotos({ sessionId: sessionId.current, projectId, trait, plants, onAnnounce: setAnnounce });
  const photosUnsaved = photos.unsaved > 0;
  const { dismissNotices } = photos;

  // Warn on a refresh or a close only for what is not yet safe on the phone: a value being typed or saved, or a
  // picture that is not yet kept on the phone. Values and pictures already in the offline queue are safe, so a
  // session that is only waiting to send never warns.
  const draftOpen = draft.value !== "" || draft.note !== "" || Boolean(draft.busy);
  useEffect(() => {
    if (!(phase === "run" && draftOpen) && !photosUnsaved) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase, draftOpen, photosUnsaved]);

  // A photo note belongs to the plant it was for; moving on dismisses the others.
  useEffect(() => {
    dismissNotices(plant?.plantId);
  }, [plant?.plantId, dismissNotices]);

  // A value that is still unsent two seconds after it was tapped gets its marker then.
  useEffect(() => {
    const due = created.filter((c) => c.queued && !offline).map((c) => c.at + MARKER_AFTER_MS - Date.now()).filter((ms) => ms > 0);
    if (!due.length) return undefined;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.min(...due) + 20);
    return () => clearTimeout(timer);
  }, [created, offline]);

  // Each answer from the sync loop: a sent value loses its marker and keeps the server id (so
  // Remove can reach it); one that needs attention stays on the phone and says so.
  const applyResult = useCallback((r) => {
    setCreated((list) =>
      list.map((c) => {
        if (c.id !== r.id) return c;
        if (r.action === "sent") return { ...c, queued: false, attention: false, serverId: r.observation?.id ?? c.serverId ?? null, clamped: Boolean(r.clamped) };
        return { ...c, attention: true };
      })
    );
    if (r.action === "sent" && r.sameDayCount > 0 && createdRef.current.some((c) => c.id === r.id)) {
      setClash((m) => ({ ...m, [r.plantId]: { count: Math.max(m[r.plantId]?.count ?? 0, r.sameDayCount + 1) } }));
    }
  }, []);
  useEffect(
    () =>
      onResult((r) => {
        resultsRef.current.set(r.id, r);
        applyResult(r);
      }),
    [onResult, applyResult]
  );

  // After moving to another plant, put focus where the next entry starts.
  useEffect(() => {
    if (phase !== "run") return;
    (typed ? inputRef.current : headingRef.current)?.focus();
  }, [focusTick, phase, typed]);

  // The setup screen may have been scrolled down: start the session at the top.
  useEffect(() => {
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, []);

  // Keep the current plant in view in the desktop side list.
  useEffect(() => {
    const el = listRef.current?.querySelector("[aria-current]");
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "nearest" });
  }, [idx, phase]);

  // The finished screen takes focus so it is announced and keyboard users are not left on a removed button.
  useEffect(() => {
    if (phase === "done") doneRef.current?.focus();
  }, [phase]);

  const goTo = useCallback((i) => {
    setNeutral("");
    setDraft(EMPTY_DRAFT);
    setIdx(i);
    setFocusTick((n) => n + 1);
  }, []);

  const finish = () => {
    setDraft(EMPTY_DRAFT);
    setPhase("done");
  };

  const advance = (message, { extra = "", waiting = 0 } = {}) => {
    const i = idx + 1;
    const said = extra ? `${message}. ${extra}` : message;
    if (i >= order.length) {
      setAnnounce(`${said}. Session finished.${waiting > 0 ? ` ${plural(waiting, "value is", "values are")} on this phone, not yet sent.` : ""}`);
      finish();
    } else {
      setAnnounce(`${said}, next ${order[i].tag}`);
      goTo(i);
    }
  };

  const save = async ({ value = draft.value, another = false } = {}) => {
    if (busyRef.current || !plant) return;
    const errors = validateDraft(trait, { value, date, note: draft.note });
    if (errors.value || errors.note) {
      setDraft((d) => ({ ...d, value, error: errors.value ?? "", noteError: errors.note ?? "", general: "" }));
      return;
    }
    busyRef.current = true;
    setDraft((d) => ({ ...d, value, error: "", noteError: "", general: "", retry: false, busy: true, storageFull: false }));
    const retryKey = `${plant.plantId}|${value}|${draft.note}`;
    try {
      // Phone first: the value is written to this account's queue and the sync loop sends it.
      const saved = await saveObservation({
        userId,
        projectId,
        plant,
        trait,
        draft: { value, date, note: draft.note },
        clientId: retryRef.current?.key === retryKey ? retryRef.current.id : undefined,
        enqueue: ready ? enqueue : null,
      });
      retryRef.current = null;
      const entry = { plantId: plant.plantId, id: saved.clientId, serverId: saved.observation?.id ?? null, text: saved.text, queued: saved.queued, at: Date.now() };
      const early = resultsRef.current.get(entry.id); // the loop can answer before this line runs
      if (early?.action === "sent") Object.assign(entry, { queued: false, serverId: early.observation?.id ?? null });
      setCreated((c) => [...c, entry]);
      setSkipped((s) => s.filter((id) => id !== plant.plantId));
      busyRef.current = false;
      const todayWord = date === localToday() ? "today" : `on ${formatObservedOn(date)}`;
      const sameDay = mine.length + 1 + (last?.observedOn?.slice(0, 10) === date ? 1 : 0);
      const extra = sameDay >= 2 ? `${sameDay} values for ${plant.tag} ${todayWord}` : "";
      const waitingAfter = queuedCount + (saved.queued ? 1 : 0);
      if (another) {
        setDraft(EMPTY_DRAFT);
        setAnnounce(`Saved ${entry.text} for ${plant.tag}${saved.queued && offline ? " on this phone, not yet sent" : ""}. Add another value.`);
        setFocusTick((n) => n + 1);
      } else {
        advance(`Saved ${entry.text} for ${plant.tag}${saved.queued && offline ? " on this phone, not yet sent" : ""}`, { extra, waiting: offline ? waitingAfter : 0 });
      }
    } catch (err) {
      busyRef.current = false;
      if (err instanceof OfflineStorageFullError) {
        // Nothing was written. The plant stays, the typed value stays, Try again re-runs this save.
        setDraft((d) => ({ ...d, busy: false, storageFull: true, general: "", retry: false }));
        return;
      }
      const failure = observationFailure(err);
      if (failure.signIn) signalSignIn?.(); // "Sign in to send": the session goes on, nothing is lost
      if (failure.retry && err?.clientId) retryRef.current = { id: err.clientId, key: retryKey };
      setDraft((d) => ({
        ...d,
        busy: false,
        error: failure.fields.value ?? "",
        noteError: failure.fields.note ?? "",
        general: failure.general || failure.fields.date || "",
        retry: failure.retry,
      }));
    }
  };

  const next = () => {
    if (draft.value !== "") save();
    else if (mine.length) advance(`${plural(mine.length, "value")} kept for ${plant.tag}`);
  };

  const skip = () => {
    if (busyRef.current) return;
    setSkipped((s) => (s.includes(plant.plantId) ? s : [...s, plant.plantId]));
    advance(`Skipped ${plant.tag}`);
  };

  const back = () => {
    if (busyRef.current || idx < 1) return;
    setAnnounce(`Back to ${order[idx - 1].tag}`);
    goTo(idx - 1);
  };

  const jump = (i) => {
    if (busyRef.current) return;
    setAnnounce(`${order[i].tag}, plant ${i + 1} of ${order.length}`);
    goTo(i);
  };

  // Takes a value back. One still waiting on the phone is cancelled there (no signal needed);
  // one the server already has is deleted online.
  const removeEntry = async (entry) => {
    if (busyRef.current) return;
    const sent = !entry.queued;
    if (sent && offline) {
      blockedTap();
      return;
    }
    busyRef.current = true;
    setNeutral("");
    setDraft((d) => ({ ...d, busy: true, general: "", retry: false }));
    try {
      let serverId = entry.serverId;
      if (entry.queued) {
        const result = await cancel(entry.id);
        if (result.cancelled) {
          setCreated((c) => c.filter((x) => x.id !== entry.id));
          setAnnounce(`Removed ${trait.name} ${entry.text} for ${plant.tag}. It was not sent.`);
          setDraft((d) => ({ ...d, busy: false }));
          return;
        }
        const answer = resultsRef.current.get(entry.id);
        serverId = answer?.observation?.id ?? serverId;
        if (!serverId) {
          if (result.reason === "attention") setDraft((d) => ({ ...d, busy: false, general: "This value was not accepted. Open the list on this phone to retry or discard it." }));
          else {
            setNeutral("This value is being sent. Try again in a moment.");
            setDraft((d) => ({ ...d, busy: false }));
          }
          return;
        }
      }
      await deleteObservation(userId, projectId, entry.plantId, serverId);
      setCreated((c) => c.filter((x) => x.id !== entry.id));
      setAnnounce(`Removed ${entry.text} for ${plant.tag}`);
      setDraft((d) => ({ ...d, busy: false }));
    } catch (err) {
      if (err?.response?.status === 404) setCreated((c) => c.filter((x) => x.id !== entry.id));
      setDraft((d) => ({ ...d, busy: false, general: err?.response?.status === 404 ? "" : `Could not remove ${entry.text}. It is still saved.` }));
    } finally {
      busyRef.current = false;
    }
  };

  const reviewSkipped = () => {
    setOrder(counts.stillSkipped);
    setIdx(0);
    setUndo({ confirm: false, busy: false, error: "", done: false });
    setPhase("run");
    setDraft(EMPTY_DRAFT);
    setFocusTick((n) => n + 1);
  };

  // Values still waiting are cancelled on the phone; the ones the server has need signal.
  const undoSession = async () => {
    setUndo((u) => ({ ...u, busy: true, error: "" }));
    const failed = [];
    for (const entry of created) {
      let serverId = entry.serverId;
      if (entry.queued) {
        try {
          const result = await cancel(entry.id);
          if (result.cancelled) continue;
        } catch (err) {
          failed.push(entry);
          continue;
        }
        serverId = resultsRef.current.get(entry.id)?.observation?.id ?? serverId;
        if (!serverId) {
          failed.push(entry);
          continue;
        }
      }
      try {
        await deleteObservation(userId, projectId, entry.plantId, serverId);
      } catch (err) {
        if (err?.response?.status !== 404) failed.push(entry);
      }
    }
    setCreated(failed);
    if (failed.length) {
      setUndo({ confirm: true, busy: false, done: false, error: `${plural(failed.length, "observation")} could not be removed. Try again.` });
    } else {
      setUndo({ confirm: false, busy: false, error: "", done: true });
    }
  };

  const undoNeedsSignal = offline && created.some((c) => !c.queued);
  const requestClose = () => (phase === "run" ? setLeaveOpen(true) : onExit());

  const jumpToFailed = () => {
    const i = order.findIndex((p) => p.plantId === photos.failed[0]?.plantId);
    if (i >= 0 && phase === "run") jump(i);
  };

  const header = (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="h6" component="h1" noWrap ref={phase === "done" ? doneRef : undefined} tabIndex={phase === "done" ? -1 : undefined} sx={{ outline: "none" }}>{phase === "run" ? `Scoring ${trait.name}` : "Session finished"}</Typography>
      </Box>
      <StatusSlot>
        {phase === "run" && <PhotoUploadChip sending={photos.sending} failed={photos.failed.length} onJump={jumpToFailed} />}
      </StatusSlot>
      <IconButton aria-label="Close scoring session" onClick={requestClose} sx={{ width: 44, height: 44 }}>
        <CloseIcon />
      </IconButton>
    </Box>
  );

  const liveRegion = <Box role="status" aria-live="polite" sx={hiddenSx}>{announce}</Box>;

  const leaveDialog = (
    <Dialog open={leaveOpen} onClose={() => setLeaveOpen(false)} aria-labelledby="leave-title">
      <DialogTitle id="leave-title">Leave this session?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          {created.length
            ? `${created.length === 1 ? "The 1 value already saved stays" : `The ${created.length} values already saved stay`} saved. You can start another session any time.`
            : "Nothing has been saved yet."}
        </DialogContentText>
        {queuedCount > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            {`${plural(queuedCount, "value is", "values are")} waiting on this phone. ${queuedCount === 1 ? "It stays" : "They stay"} safe and ${queuedCount === 1 ? "sends" : "send"} when you have signal.`}
          </DialogContentText>
        )}
        {photos.sending - photos.kept > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            {`${plural(photos.sending - photos.kept, "photo")} ${photos.sending - photos.kept === 1 ? "is" : "are"} still sending. They keep going if you stay in the app, but closing it stops them.`}
          </DialogContentText>
        )}
        {photos.kept > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            {`${plural(photos.kept, "photo")} ${photos.kept === 1 ? "is" : "are"} saved on this phone and will send.`}
          </DialogContentText>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button onClick={() => setLeaveOpen(false)} autoFocus sx={{ minHeight: 44 }}>Keep scoring</Button>
        <Button variant="contained" onClick={onExit} sx={{ minHeight: 44 }}>Leave session</Button>
      </DialogActions>
    </Dialog>
  );

  // ---- Finished ----
  if (phase === "done") {
    return (
      <Box sx={{ maxWidth: 520 }}>
        {header}
        {liveRegion}
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Box sx={{ p: 2, borderRadius: 2, border: 1, borderColor: "divider", display: "grid", gap: 1 }}>
            <Box sx={{ color: "primary.main" }}><CheckCircleOutlineIcon fontSize="large" /></Box>
            <Typography variant="h6" component="h2">{`${trait.name}: session finished`}</Typography>
            <Typography>
              {`${counts.scored} of ${counts.total} plants scored · ${plural(counts.saved, "observation")} saved · ${counts.skipped} skipped`}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {queuedCount > 0 ? `Dated ${formatObservedOn(date)}.` : `Dated ${formatObservedOn(date)}. Everything is already saved to each plant's history.`}
            </Typography>
            {queuedCount > 0 && (
              <Typography variant="body2" color="text.secondary" data-testid="session-waiting">
                {`${plural(queuedCount, "value is", "values are")} saved on this phone, not yet sent. ${queuedCount === 1 ? "It sends" : "They send"} when you have signal.`}
              </Typography>
            )}
            {photos.addedCount > 0 && (
              <Typography sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                <PhotoCameraOutlinedIcon fontSize="small" aria-hidden="true" />
                {plural(photos.addedCount, "photo") + " added"}
              </Typography>
            )}
          </Box>
          {photos.sending - photos.kept > 0 && (
            <Alert severity="info">{`${plural(photos.sending - photos.kept, "photo")} ${photos.sending - photos.kept === 1 ? "is" : "are"} still sending. Keep the app open until they finish.`}</Alert>
          )}
          {photos.kept > 0 && (
            <Alert severity="info">{`${plural(photos.kept, "photo")} ${photos.kept === 1 ? "is" : "are"} saved on this phone and will send. You can close the app.${isIos ? " Open Seeds-Bank with signal to finish sending." : ""}`}</Alert>
          )}
          {photos.failed.length > 0 && (
            <Alert
              severity="error"
              action={
                <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap", justifyContent: "flex-end" }}>
                  {photos.failed.some((t) => t.retry) && <Button color="inherit" onClick={photos.retryFailed} sx={{ minHeight: 44, fontWeight: 700 }}>Retry failed photos</Button>}
                  <Button color="inherit" onClick={photos.removeFailed} sx={{ minHeight: 44, fontWeight: 700 }}>Remove failed photos</Button>
                </Box>
              }
            >
              {`${photos.failed.length} ${photos.failed.length === 1 ? "photo" : "photos"} did not upload.`}
            </Alert>
          )}
          {counts.scored > 0 && rankTargets.length > 0 && (
            <Box sx={{ p: 2, borderRadius: 2, border: 1, borderColor: "divider", display: "grid", gap: 1, justifyItems: "start" }}>
              <Typography variant="h6" component="h2">Ready to choose?</Typography>
              <Typography variant="body2" color="text.secondary">Rank these plants against your targets, then keep, maybe or discard each one.</Typography>
              <Button
                variant="outlined"
                startIcon={<LeaderboardOutlinedIcon />}
                aria-haspopup={rankTargets.length > 1 ? "menu" : undefined}
                onClick={(e) => (rankTargets.length === 1 ? goSelect(rankTargets[0].id) : setRankAnchor(e.currentTarget))}
                sx={{ minHeight: 44 }}
              >
                Rank these plants
              </Button>
              <PopulationMenu
                anchorEl={rankAnchor}
                onClose={() => setRankAnchor(null)}
                groups={[{ lineId: "scored", lineName: "", items: rankTargets.map((t) => ({ id: t.id, text: `${t.name} · ${t.n} scored` })) }]}
                onPick={(id) => {
                  setRankAnchor(null);
                  goSelect(id);
                }}
              />
            </Box>
          )}
          {undo.done && <Alert severity="success">Session removed. Earlier history is untouched.</Alert>}
          {undo.confirm && (
            <Alert severity="warning" role="alert" sx={{ alignItems: "flex-start" }}>
              <Typography sx={{ fontWeight: 700 }}>{`Remove all ${plural(created.length, "observation")} from this session?`}</Typography>
              <Typography variant="body2">Plants keep their earlier history. Photos stay.</Typography>
              {undo.error && <Typography variant="body2" color="error">{undo.error}</Typography>}
              <Box sx={{ display: "flex", gap: 1, mt: 1 }}>
                <Button autoFocus disabled={undo.busy} onClick={() => setUndo((u) => ({ ...u, confirm: false, error: "" }))} sx={{ minHeight: 44 }}>Keep them</Button>
                <Button color="error" variant="contained" disabled={undo.busy} onClick={undoSession} sx={{ minHeight: 44 }}>Remove</Button>
              </Box>
            </Alert>
          )}
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            {counts.skipped > 0 && (
              <Button variant="outlined" size="large" onClick={reviewSkipped} sx={{ minHeight: 48 }}>{`Review ${counts.skipped} skipped`}</Button>
            )}
            <Button variant="contained" size="large" onClick={onExit} sx={{ minHeight: 48 }}>Done</Button>
            <Button
              size="large"
              startIcon={<UndoIcon />}
              disabled={created.length === 0 || undo.confirm}
              aria-disabled={undoNeedsSignal ? "true" : undefined}
              aria-describedby={undoNeedsSignal ? "undo-needs-signal" : undefined}
              onClick={(e) => {
                if (undoNeedsSignal) {
                  blockedTap(e);
                  return;
                }
                setUndo({ confirm: true, busy: false, error: "", done: false });
              }}
              sx={{ minHeight: 48, ...(undoNeedsSignal ? { opacity: 0.6 } : null) }}
            >
              Undo session
            </Button>
            {undoNeedsSignal && (
              <Typography id="undo-needs-signal" variant="caption" color="text.secondary" sx={{ flexBasis: "100%" }}>
                Needs signal to remove values already sent
              </Typography>
            )}
          </Box>
        </Box>
      </Box>
    );
  }

  // ---- Running ----
  const pct = Math.round((idx / order.length) * 100);
  const hasValue = draft.value !== "";
  const isLast = idx >= order.length - 1;
  const primary = `${isLast ? "Save and finish" : "Save and next"}`;
  const nextLabel = hasValue ? primary : mine.length ? (isLast ? "Finish" : "Next plant") : primary;
  const canNext = hasValue || mine.length > 0;

  const clashCount = Math.max(mine.length + (last?.observedOn?.slice(0, 10) === date ? 1 : 0), clash[plant.plantId]?.count ?? 0);
  const clashTime = tapTime(mine[mine.length - 1]?.at);

  const card = (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, minWidth: 0 }}>
      <Box>
        <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
          <Typography sx={{ fontWeight: 700 }}>{`Plant ${idx + 1} of ${order.length}`}</Typography>
          <Typography variant="body2" color="text.secondary">{`${trait.name} · ${formatObservedOn(date)}`}</Typography>
        </Box>
        <LinearProgress
          variant="determinate"
          value={pct}
          aria-label="Session progress"
          aria-valuetext={`Plant ${idx + 1} of ${order.length}`}
          sx={{ my: 1, height: 8, borderRadius: 4 }}
        />
        {order.length <= STRIP_MAX && <Strip order={order} current={idx} createdIds={createdIds} skippedIds={skipped} onGo={jump} />}
      </Box>

      <Box>
        <Typography component="h2" ref={headingRef} tabIndex={-1} sx={{ fontFamily: "monospace", fontWeight: 700, fontSize: "1.375rem", outline: "none", overflowWrap: "anywhere" }}>
          {plant.tag}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {last ? `Last ${formatObservationValue(trait, last)} · ${formatObservedOn(last.observedOn)}` : "No earlier value"}
        </Typography>
      </Box>

      {draft.storageFull && <StorageFullAlert waiting={waitingOnPhone} onRetry={() => save({ value: draft.value })} />}

      {photos.enabled && (
        <ScorePhotoBlock
          userId={userId}
          projectId={projectId}
          plant={plant}
          trait={trait}
          date={date}
          photoCount={photos.countFor(plant)}
          session={sessionId.current}
          notice={photos.notices[plant.plantId]}
          onPicked={() => {
            if (!typed || !inputRef.current) return false;
            inputRef.current.focus();
            return true;
          }}
        />
      )}

      {mine.length > 0 && (
        <Box role="group" aria-label="Saved for this plant" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {mine.map((c) => (
            <SavedChip key={c.id} entry={c} traitName={trait.name} showMarker={lateEntry(c)} disabled={draft.busy} needsSignal={offline && !c.queued} onRemove={() => removeEntry(c)} />
          ))}
        </Box>
      )}
      {unsentHere.length > 0 && (
        <Typography data-testid="unsent-line" variant="body2" color="text.secondary" sx={{ display: "flex", alignItems: "flex-start", gap: 0.75, fontSize: "0.8125rem" }}>
          <CloudUploadOutlinedIcon aria-hidden="true" sx={{ fontSize: 14, mt: "2px", flexShrink: 0 }} />
          {offline ? "Saved on this phone, not yet sent. It will send when you are back online." : "Saved on this phone, not yet sent."}
        </Typography>
      )}
      {mine.some((c) => c.attention) && (
        <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8125rem" }}>
          One value was not accepted. Open the list on this phone to retry or discard it.
        </Typography>
      )}
      {mine.some((c) => c.clamped) && (
        <Typography variant="body2" color="text.secondary" sx={{ fontSize: "0.8125rem" }}>
          The clock on this phone looked wrong, so the server adjusted the time of one value.
        </Typography>
      )}
      <ClashNotice tag={plant.tag} count={clashCount} time={clashTime} when={date === localToday() ? "today" : `on ${formatObservedOn(date)}`} />

      {typed ? (
        <TextField
          key={`${plant.plantId}-${mine.length}`}
          inputRef={inputRef}
          label={`Value for ${plant.tag}`}
          value={draft.value}
          onChange={(e) => setDraft((d) => ({ ...d, value: e.target.value, error: "", general: "", retry: false }))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent?.isComposing && trait.type === "number") {
              e.preventDefault();
              if (e.shiftKey) save({ another: true });
              else next();
            }
          }}
          error={Boolean(draft.error)}
          helperText={draft.error || (trait.type === "text" ? `${draft.value.length} / ${TEXT_VALUE_LIMIT}` : hint) || undefined}
          multiline={trait.type === "text"}
          minRows={trait.type === "text" ? 3 : undefined}
          autoComplete="off"
          fullWidth
          inputProps={{
            ...(trait.type === "number" ? { inputMode: "decimal" } : { maxLength: TEXT_VALUE_LIMIT }),
            "aria-invalid": Boolean(draft.error),
          }}
          InputProps={{
            endAdornment: trait.type === "number" && trait.unit ? <InputAdornment position="end">{trait.unit}</InputAdornment> : undefined,
            sx: trait.type === "number" ? { fontSize: "1.75rem", minHeight: 72, fontWeight: 700 } : undefined,
          }}
        />
      ) : (
        <Box>
          <ValueChoices trait={trait} plantTag={plant.tag} value={draft.value} disabled={draft.busy} onPick={(v) => (oneTap ? save({ value: v }) : setDraft((d) => ({ ...d, value: v, error: "", general: "", retry: false })))} />
          {draft.error && <Typography variant="caption" color="error" role="alert" sx={{ display: "block", mt: 0.5 }}>{draft.error}</Typography>}
        </Box>
      )}

      {draft.showNote ? (
        <TextField
          label="Note (optional)"
          value={draft.note}
          onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value, noteError: "" }))}
          error={Boolean(draft.noteError)}
          helperText={draft.noteError || undefined}
          inputProps={{ maxLength: NOTE_LIMIT }}
          sx={{ "& .MuiInputBase-root": { minHeight: 48 } }}
        />
      ) : (
        <Box>
          <Button startIcon={<AddIcon />} onClick={() => setDraft((d) => ({ ...d, showNote: true }))} sx={{ minHeight: 44 }}>Add a note</Button>
        </Box>
      )}

      {neutral && (
        <Typography data-testid="neutral-note" variant="body2" color="text.secondary" sx={{ fontSize: "0.8125rem" }}>
          {neutral}
        </Typography>
      )}
      {draft.general && (
        <Alert
          severity="error"
          role="alert"
          action={draft.retry ? <Button color="inherit" size="small" disabled={draft.busy} onClick={() => save()} sx={{ minHeight: 44, fontWeight: 700 }}>Retry</Button> : undefined}
        >
          {draft.general}
        </Alert>
      )}

      {oneTap && <Typography variant="body2" color="text.secondary">Tapping a value saves it and moves on. Use Back to fix a mistake.</Typography>}

      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        {typed && (
          <Button variant="outlined" startIcon={<AddIcon />} disabled={!hasValue || draft.busy} onClick={() => save({ another: true })} sx={{ minHeight: 48 }}>
            Add another
          </Button>
        )}
        {(!oneTap || mine.length > 0) && (
          <Button variant="contained" endIcon={<ArrowForwardIcon />} disabled={!canNext || draft.busy} onClick={next} sx={{ minHeight: 48, flex: 1, minWidth: 150 }}>
            {nextLabel}
          </Button>
        )}
      </Box>
      <Box sx={{ display: "flex", gap: 1 }}>
        <Button variant="outlined" startIcon={<ArrowBackIcon />} disabled={idx < 1 || draft.busy} onClick={back} sx={{ minHeight: 48, flex: 1 }}>Back</Button>
        <Button variant="outlined" startIcon={<SkipNextIcon />} disabled={draft.busy} onClick={skip} sx={{ minHeight: 48, flex: 1 }}>Skip plant</Button>
      </Box>
      {trait.type === "number" && (
        <Typography variant="caption" color="text.secondary" sx={{ display: { xs: "none", md: "block" } }}>
          Enter saves and moves on. Shift and Enter saves and adds another value.
        </Typography>
      )}
    </Box>
  );

  const list = (
    <Box component="ul" ref={listRef} aria-label="Plants" sx={{ display: { xs: "none", md: "block" }, listStyle: "none", m: 0, p: 0, maxHeight: "70vh", overflowY: "auto", border: 1, borderColor: "divider", borderRadius: 2 }}>
      {order.map((p, i) => {
        const text = created.filter((c) => c.plantId === p.plantId).map((c) => c.text).join(", ") || (skipped.includes(p.plantId) ? "Skipped" : "");
        return (
          <li key={p.plantId}>
            <ButtonBase
              onClick={() => jump(i)}
              aria-current={i === idx ? "step" : undefined}
              sx={{ width: "100%", minHeight: 44, px: 1.5, justifyContent: "space-between", gap: 1, bgcolor: i === idx ? "action.selected" : "transparent" }}
            >
              <Typography component="span" sx={{ fontFamily: "monospace", fontSize: "0.8125rem" }}>{p.tag}</Typography>
              <Typography component="span" variant="body2" color="text.secondary" noWrap sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                {photos.countFor(p) > 0 && (
                  <Box component="span" role="img" aria-label={plural(photos.countFor(p), "photo")} sx={{ display: "inline-flex", alignItems: "center", gap: 0.25 }}>
                    <PhotoCameraOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
                    <span aria-hidden="true">{photos.countFor(p)}</span>
                  </Box>
                )}
                {text}
              </Typography>
            </ButtonBase>
          </li>
        );
      })}
    </Box>
  );

  return (
    <Box>
      {header}
      {liveRegion}
      {capped && <Alert severity="info" sx={{ mb: 2 }}>{`This session covers the first ${plants.length} plants only.`}</Alert>}
      <Box sx={{ display: { md: "grid" }, gridTemplateColumns: { md: "260px minmax(0, 560px)" }, gap: 3, alignItems: "start" }}>
        {list}
        {card}
      </Box>
      {leaveDialog}
    </Box>
  );
}
