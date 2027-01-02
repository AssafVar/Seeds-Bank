import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import Collapse from "@mui/material/Collapse";
import LinearProgress from "@mui/material/LinearProgress";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { createObservations, deleteObservation, updateObservation } from "../../services/serverCalls";
import useOfflineData from "../../hooks/useOfflineData";
import { saveObservation, tapTime } from "../../libs/saveObservation";
import { OfflineStorageFullError } from "../../libs/offlineStorage";
import { latestFor } from "../../libs/traits";
import {
  bodyFromObservation,
  draftFromObservation,
  formatObservationValue,
  formatObservedOn,
  itemFromObservation,
  localToday,
  newDraft,
  observationFailure,
  updateBody,
  validateDraft,
} from "../../libs/observations";
import ClashNotice from "../offline/ClashNotice.jsx";
import StorageFullAlert from "../offline/StorageFullAlert.jsx";
import ObservationForm from "./ObservationForm.jsx";
import ObservationHistory from "./ObservationHistory.jsx";
import PlantAiProvider from "../ai/PlantAiProvider.jsx";
import AiSuggestPanel from "../ai/AiSuggestPanel.jsx";
import AiSuggestionRow, { IfNoSuggestion } from "../ai/AiSuggestionRow.jsx";
import WarningAmberOutlinedIcon from "@mui/icons-material/WarningAmberOutlined";

// The Traits block of the plant sheet: each active trait with its latest value,
// a form to record a new one, and its history. Observation writes do not
// change the plant's version, so after each one `onRefresh` refetches the plant.
//
// onSaveAndNext(traitId, date): the page moves the sheet to the next plant.
// onStale(): the trait or plant is gone or archived; reload them.
export default function PlantTraitsSection({
  userId,
  projectId,
  plant,
  traits,
  traitsStatus = "ready",
  onRetryTraits,
  traitsPath,
  resume = null,
  nextLabel = "Save and next plant",
  onSaveAndNext,
  onDirtyChange,
  onRefresh,
  onStale,
  onReviewingChange,
  announce,
  showToast,
}) {
  const [expanded, setExpanded] = useState(() => new Set(resume ? [resume.traitId] : []));
  const [drafts, setDrafts] = useState(() => {
    const t = resume && traits.find((x) => x.id === resume.traitId);
    return t ? { [t.id]: newDraft(t, resume.date || localToday()) } : {};
  });
  const [versions, setVersions] = useState({});
  const [clashes, setClashes] = useState({}); // traitId -> { count, time, date } for values saved here today
  const { ready, enqueue, cancel: cancelQueued, onResult, offline, counts, signalSignIn } = useOfflineData();
  const sentRef = useRef(new Map()); // clientId -> server observation id, for Undo
  const retryRef = useRef(null); // { id, key } of a direct save whose answer did not come
  const rootRef = useRef(null);
  const focusAfter = useRef(null);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    []
  );

  // A value saved from here goes out a moment later: when it arrives, the history reloads.
  useEffect(
    () =>
      onResult((r) => {
        if (r.action !== "sent") return;
        sentRef.current.set(r.id, r.observation?.id ?? null);
        if (r.plantId !== plant.plantId || !mounted.current) return;
        setVersions((v) => Object.fromEntries(traits.map((t) => [t.id, (v[t.id] ?? 0) + 1])));
        Promise.resolve(onRefresh?.()).catch(() => null);
      }),
    [onResult, plant.plantId, traits, onRefresh]
  );

  const dirty = Object.values(drafts).some((d) => d.touched);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Return focus to the trait's "Add observation" button once the form is gone.
  useEffect(() => {
    if (!focusAfter.current) return;
    const el = rootRef.current?.querySelector(focusAfter.current);
    focusAfter.current = null;
    el?.focus();
  }, [drafts]);

  const setDraft = useCallback((traitId, changes) => {
    setDrafts((prev) => (prev[traitId] ? { ...prev, [traitId]: { ...prev[traitId], ...changes } } : prev));
  }, []);
  const dropDraft = useCallback((traitId, focusSelector) => {
    focusAfter.current = focusSelector === false ? null : `[data-add-for="${traitId}"]`;
    setDrafts((prev) => {
      const { [traitId]: gone, ...rest } = prev;
      return rest;
    });
  }, []);
  const bump = (traitId) => setVersions((v) => ({ ...v, [traitId]: (v[traitId] ?? 0) + 1 }));
  const refresh = () => Promise.resolve(onRefresh?.()).catch(() => null);

  const toggle = (id) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const openNew = (trait) => {
    setExpanded((prev) => new Set(prev).add(trait.id));
    setDrafts((prev) => (prev[trait.id] ? prev : { ...prev, [trait.id]: newDraft(trait, localToday()) }));
  };
  const openEdit = (trait, obs) => {
    setExpanded((prev) => new Set(prev).add(trait.id));
    setDrafts((prev) => ({ ...prev, [trait.id]: draftFromObservation(trait, obs) }));
  };

  // A trait or plant that is gone, or a trait archived meanwhile: say so, then reload.
  const handleGone = (failure) => {
    showToast?.(failure.general, "error");
    onStale?.();
  };

  const submit = async (trait, andNext) => {
    const d = drafts[trait.id];
    if (!d || d.busy) return;
    const errors = validateDraft(trait, d);
    if (Object.keys(errors).length) {
      setDraft(trait.id, { errors, general: "", retry: false });
      focusAfter.current = `form[data-trait="${trait.id}"] [aria-invalid="true"], form[data-trait="${trait.id}"] [data-invalid="true"]`;
      return;
    }
    setDraft(trait.id, { busy: true, errors: {}, general: "", retry: false, storageFull: null });
    try {
      if (d.editId !== null) {
        const previous = d.original;
        await updateObservation(userId, projectId, plant.plantId, d.editId, updateBody(trait, d));
        showToast?.("Observation updated", "success", {
          label: "Undo",
          onClick: async () => {
            try {
              await updateObservation(userId, projectId, plant.plantId, previous.id, bodyFromObservation(previous));
              if (mounted.current) bump(trait.id);
              await refresh();
              announce?.(`Restored the earlier ${trait.name} observation.`);
            } catch (err) {
              showToast?.(observationFailure(err, "Could not undo. Nothing was changed.").general, "error");
            }
          },
        });
      } else {
        const key = `${plant.plantId}|${trait.id}|${d.value}|${d.date}|${d.note}`;
        const saved = await saveObservation({
          userId,
          projectId,
          plant,
          trait,
          draft: d,
          clientId: retryRef.current?.key === key ? retryRef.current.id : undefined,
          enqueue: ready ? enqueue : null,
        });
        retryRef.current = null;
        const prior = clashes[trait.id]?.date === d.date ? clashes[trait.id].count : latestFor(plant, trait.id)?.observedOn?.slice(0, 10) === d.date ? 1 : 0;
        setClashes((c) => ({ ...c, [trait.id]: { count: prior + 1, date: d.date, time: tapTime() } }));
        if (saved.queued) {
          const id = saved.clientId;
          showToast?.(offline ? "Saved on this phone. It will send when you are back online." : `${trait.name} saved for ${plant.tag}`, "success", {
            label: "Undo",
            onClick: async () => {
              try {
                const result = await cancelQueued(id);
                if (!result.cancelled) {
                  const serverId = sentRef.current.get(id);
                  if (!serverId) {
                    showToast?.("This value is being sent. Try again in a moment.", "info");
                    return;
                  }
                  await deleteObservation(userId, projectId, plant.plantId, serverId);
                }
                if (mounted.current) bump(trait.id);
                await refresh();
                announce?.(`Removed the ${trait.name} value for ${plant.tag}.`);
              } catch (err) {
                showToast?.(observationFailure(err, "Could not undo. Nothing was changed.").general, "error");
              }
            },
          });
        } else {
          const obs = saved.observation;
          showToast?.(`${trait.name} saved for ${plant.tag}`, "success", obs
            ? {
                label: "Undo",
                onClick: async () => {
                  try {
                    await deleteObservation(userId, projectId, plant.plantId, obs.id);
                    if (mounted.current) bump(trait.id);
                    await refresh();
                    announce?.(`Removed the ${trait.name} value for ${plant.tag}.`);
                  } catch (err) {
                    showToast?.(observationFailure(err, "Could not undo. Nothing was changed.").general, "error");
                  }
                },
              }
            : null);
        }
      }
    } catch (err) {
      if (err instanceof OfflineStorageFullError) {
        setDraft(trait.id, { busy: false, general: "", retry: false, errors: {}, storageFull: { andNext } });
        return;
      }
      const failure = observationFailure(err);
      if (failure.signIn) signalSignIn?.();
      if (failure.retry && err?.clientId) retryRef.current = { id: err.clientId, key: `${plant.plantId}|${trait.id}|${d.value}|${d.date}|${d.note}` };
      if (failure.gone || failure.archived) {
        dropDraft(trait.id);
        handleGone(failure);
        return;
      }
      setDraft(trait.id, { busy: false, errors: failure.fields, general: failure.general, retry: failure.retry });
      return;
    }
    bump(trait.id);
    refresh();
    dropDraft(trait.id, andNext ? false : undefined);
    if (andNext) onSaveAndNext?.(trait.id, d.date);
  };

  const remove = async (trait, obs) => {
    try {
      await deleteObservation(userId, projectId, plant.plantId, obs.id);
    } catch (err) {
      const failure = observationFailure(err, "Could not delete. Nothing was changed.");
      if (failure.gone) handleGone(failure);
      else showToast?.(failure.general, "error");
      return;
    }
    bump(trait.id);
    refresh();
    showToast?.("Observation deleted", "success", {
      label: "Undo",
      onClick: async () => {
        try {
          await createObservations(userId, projectId, plant.plantId, { items: [itemFromObservation(obs)] });
          if (mounted.current) bump(trait.id);
          await refresh();
          announce?.(`Restored the ${trait.name} observation.`);
        } catch (err) {
          showToast?.(observationFailure(err, "Could not undo. Nothing was changed.").general, "error");
        }
      },
    });
  };

  const cancel = (trait) => dropDraft(trait.id);

  const aiOn = traitsStatus === "ready" && traits.some((t) => t.aiSuggest && !t.archived);

  return (
    <PlantAiProvider
      enabled={aiOn}
      userId={userId}
      projectId={projectId}
      plant={plant}
      traits={traits}
      onRefresh={onRefresh}
      showToast={showToast}
      announce={announce}
      onReviewingChange={onReviewingChange}
    >
    <Box ref={rootRef} component="section" aria-labelledby="plant-traits-heading" sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Typography id="plant-traits-heading" variant="subtitle1" component="h3" sx={{ fontWeight: 700 }}>
        Traits
      </Typography>
      {traitsStatus === "loading" && <LinearProgress aria-label="Loading traits" />}
      {traitsStatus === "error" && (
        <Alert severity="error" action={<Button color="inherit" onClick={onRetryTraits} sx={{ minHeight: 44 }}>Retry</Button>}>
          Could not load the project's traits. Check your connection and try again.
        </Alert>
      )}
      {traitsStatus === "ready" && traits.length === 0 && (
        <Alert severity="info" icon={false}>
          <Typography sx={{ fontWeight: 700 }}>No traits yet</Typography>
          <Typography variant="body2">Define traits in the project to record observations here.</Typography>
          {traitsPath && (
            <Button component={RouterLink} to={traitsPath} sx={{ minHeight: 44, mt: 0.5 }}>
              Go to Traits
            </Button>
          )}
        </Alert>
      )}
      {aiOn && <AiSuggestPanel />}
      {traits.map((trait) => {
        const latest = latestFor(plant, trait.id);
        const draft = drafts[trait.id];
        const open = expanded.has(trait.id) || Boolean(draft);
        const panelId = `trait-panel-${trait.id}`;
        return (
          <Paper key={trait.id} variant="outlined" sx={{ borderRadius: 2 }}>
            <ButtonBase
              onClick={() => toggle(trait.id)}
              aria-expanded={open}
              aria-controls={panelId}
              sx={{ display: "flex", flexWrap: trait.type === "text" ? "wrap" : "nowrap", width: "100%", columnGap: 1, px: 1.5, py: 1, minHeight: 56, textAlign: "left", justifyContent: "flex-start", alignItems: "center", borderRadius: 2 }}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography component="span" sx={{ display: "block", fontWeight: 650 }}>
                  {trait.name}
                </Typography>
                {trait.aiSuggest && trait.aiLessReliable && (
                  <Chip component="span" size="small" color="warning" variant="outlined" icon={<WarningAmberOutlinedIcon />} label="Less reliable" sx={{ mt: 0.5, height: 22 }} />
                )}
                <Typography component="span" variant="caption" color="text.secondary" sx={{ display: "block" }}>
                  {latest ? formatObservedOn(latest.observedOn) : <IfNoSuggestion trait={trait}>No observations yet</IfNoSuggestion>}
                </Typography>
                {clashes[trait.id]?.count >= 2 && clashes[trait.id].date === localToday() && (
                  <Chip component="span" size="small" variant="outlined" label={`${clashes[trait.id].count} values today`} sx={{ mt: 0.5, height: 22 }} />
                )}
              </Box>
              {/* Long free text goes on its own line below the name and is cut at two lines; the history shows it in full. */}
              <Typography
                component="span"
                sx={{
                  fontWeight: 700,
                  fontSize: "1.0625rem",
                  overflowWrap: "anywhere",
                  display: "-webkit-box",
                  WebkitBoxOrient: "vertical",
                  WebkitLineClamp: 2,
                  overflow: "hidden",
                  ...(trait.type === "text" ? { order: 3, flexBasis: "100%", mt: 0.5, fontWeight: 600, fontSize: "0.9375rem" } : { textAlign: "right", maxWidth: "50%" }),
                }}
              >
                {latest ? formatObservationValue(trait, latest) : <IfNoSuggestion trait={trait}><span aria-label="No value">—</span></IfNoSuggestion>}
              </Typography>
              {open ? <ExpandLessIcon aria-hidden="true" sx={{ order: 2 }} /> : <ExpandMoreIcon aria-hidden="true" sx={{ order: 2 }} />}
            </ButtonBase>
            <AiSuggestionRow trait={trait} onScoreSelf={() => openNew(trait)} />
            <Collapse in={open} unmountOnExit>
              <Box id={panelId} sx={{ borderTop: 1, borderColor: "divider", p: 1.5, display: "flex", flexDirection: "column", gap: 1.5 }}>
                {draft?.storageFull && (
                  <StorageFullAlert waiting={counts.pending + counts.sending} onRetry={() => submit(trait, Boolean(draft.storageFull.andNext))} />
                )}
                {draft ? (
                  <ObservationForm
                    trait={trait}
                    draft={draft}
                    nextLabel={nextLabel}
                    onChange={(changes) => setDraft(trait.id, changes)}
                    onSave={() => submit(trait, false)}
                    onSaveAndNext={onSaveAndNext ? () => submit(trait, true) : null}
                    onCancel={() => cancel(trait)}
                  />
                ) : (
                  <Box>
                    <Button variant="outlined" startIcon={<AddIcon />} data-add-for={trait.id} onClick={() => openNew(trait)} sx={{ minHeight: 44 }}>
                      Add observation
                    </Button>
                  </Box>
                )}
                {clashes[trait.id] && <ClashNotice tag={plant.tag} count={clashes[trait.id].count} time={clashes[trait.id].time} when={clashes[trait.id].date === localToday() ? "today" : `on ${formatObservedOn(clashes[trait.id].date)}`} />}
                <ObservationHistory
                  userId={userId}
                  projectId={projectId}
                  plantId={plant.plantId}
                  trait={trait}
                  version={versions[trait.id] ?? 0}
                  hidden={Boolean(draft)}
                  editingId={draft?.editId ?? null}
                  onEdit={(obs) => openEdit(trait, obs)}
                  onDelete={(obs) => remove(trait, obs)}
                  onGone={() => handleGone({ general: "This plant or trait no longer exists. The list has been refreshed." })}
                />
              </Box>
            </Collapse>
          </Paper>
        );
      })}
    </Box>
    </PlantAiProvider>
  );
}
