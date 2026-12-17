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
import { createObservations, deleteObservation } from "../../services/serverCalls";
import {
  NOTE_LIMIT,
  TEXT_VALUE_LIMIT,
  createItem,
  formatObservationValue,
  formatObservedOn,
  observationFailure,
  sortedOptions,
  validateDraft,
  valueHint,
} from "../../libs/observations";
import { latestFor, plural, sessionCounts } from "../../libs/scoring";
import { selectPath } from "../../libs/selection";
import { newPhotoId } from "../../libs/photos";
import useScorePhotos from "../../hooks/useScorePhotos";
import PopulationMenu from "../selection/PopulationMenu.jsx";
import PhotoUploadChip from "../photos/PhotoUploadChip.jsx";
import StatusSlot from "../offline/StatusSlot.jsx";
import ScorePhotoBlock from "../photos/ScorePhotoBlock.jsx";

const STRIP_MAX = 30;
const EMPTY_DRAFT = { value: "", note: "", showNote: false, error: "", noteError: "", general: "", retry: false, busy: false };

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
  const counts = sessionCounts(plants, created, skipped);
  const rankTargets = useMemo(() => scoredPopulations(plants, created, populationNames), [plants, created, populationNames]);
  const goSelect = (populationId) => navigate(selectPath(projectId, populationId), { state: { from: location.state?.from ?? `/app/projects/${projectId}/lines` } });
  const last = latestFor(plant ?? {}, trait.id);
  const hint = valueHint(trait);
  const photos = useScorePhotos({ sessionId: sessionId.current, projectId, trait, plants, onAnnounce: setAnnounce });
  const photosUnsaved = photos.unsaved > 0;
  const { dismissNotices } = photos;

  // Keep what a refresh or a close would lose in view: leaving mid-session asks first. After the
  // last plant it still asks while a picture of this session has not reached the server.
  useEffect(() => {
    if (phase !== "run" && !(phase === "done" && photosUnsaved)) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase, photosUnsaved]);

  // A photo note belongs to the plant it was for; moving on dismisses the others.
  useEffect(() => {
    dismissNotices(plant?.plantId);
  }, [plant?.plantId, dismissNotices]);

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
    setDraft(EMPTY_DRAFT);
    setIdx(i);
    setFocusTick((n) => n + 1);
  }, []);

  const finish = () => {
    setDraft(EMPTY_DRAFT);
    setPhase("done");
  };

  const advance = (message) => {
    const i = idx + 1;
    if (i >= order.length) {
      setAnnounce(`${message}. Session finished.`);
      finish();
    } else {
      setAnnounce(`${message}, next ${order[i].tag}`);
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
    setDraft((d) => ({ ...d, value, error: "", noteError: "", general: "", retry: false, busy: true }));
    try {
      const result = await createObservations(userId, projectId, plant.plantId, { items: [createItem(trait, { value, date, note: draft.note })] });
      const obs = Array.isArray(result) ? result[0] : null;
      const entry = { plantId: plant.plantId, id: obs?.id, text: obs ? formatObservationValue(trait, obs) : value };
      setCreated((c) => [...c, entry]);
      setSkipped((s) => s.filter((id) => id !== plant.plantId));
      busyRef.current = false;
      if (another) {
        setDraft(EMPTY_DRAFT);
        setAnnounce(`Saved ${entry.text} for ${plant.tag}. Add another value.`);
        setFocusTick((n) => n + 1);
      } else {
        advance(`Saved ${entry.text} for ${plant.tag}`);
      }
    } catch (err) {
      busyRef.current = false;
      const failure = observationFailure(err);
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

  const removeEntry = async (entry) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setDraft((d) => ({ ...d, busy: true, general: "", retry: false }));
    try {
      await deleteObservation(userId, projectId, entry.plantId, entry.id);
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

  const undoSession = async () => {
    setUndo((u) => ({ ...u, busy: true, error: "" }));
    const failed = [];
    for (const entry of created) {
      try {
        await deleteObservation(userId, projectId, entry.plantId, entry.id);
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
        {photos.sending > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            {`${plural(photos.sending, "photo")} ${photos.sending === 1 ? "is" : "are"} still sending. They keep going if you stay in the app, but closing it stops them.`}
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
              {`Dated ${formatObservedOn(date)}. Everything is already saved to each plant's history.`}
            </Typography>
            {photos.addedCount > 0 && (
              <Typography sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                <PhotoCameraOutlinedIcon fontSize="small" aria-hidden="true" />
                {plural(photos.addedCount, "photo") + " added"}
              </Typography>
            )}
          </Box>
          {photos.sending > 0 && (
            <Alert severity="info">{`${plural(photos.sending, "photo")} ${photos.sending === 1 ? "is" : "are"} still sending. Keep the app open until they finish.`}</Alert>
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
              onClick={() => setUndo({ confirm: true, busy: false, error: "", done: false })}
              sx={{ minHeight: 48 }}
            >
              Undo session
            </Button>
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
            <Box key={c.id} sx={{ display: "inline-flex", alignItems: "center", pl: 1.5, border: 1, borderColor: "divider", borderRadius: 5, minHeight: 44 }}>
              <CheckIcon fontSize="small" color="primary" />
              <Typography component="span" sx={{ mx: 0.75, overflowWrap: "anywhere" }}>{c.text}</Typography>
              <IconButton aria-label={`Remove ${c.text}`} onClick={() => removeEntry(c)} disabled={draft.busy} sx={{ width: 44, height: 44 }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </Box>
          ))}
        </Box>
      )}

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
