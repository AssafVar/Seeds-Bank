import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import IconButton from "@mui/material/IconButton";
import LinearProgress from "@mui/material/LinearProgress";
import Typography from "@mui/material/Typography";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import SmartphoneOutlinedIcon from "@mui/icons-material/SmartphoneOutlined";
import StraightenIcon from "@mui/icons-material/Straighten";
import { visuallyHidden } from "@mui/utils";
import { getObservations } from "../../services/serverCalls";
import { HISTORY_PAGE_SIZE, formatObservationValue, formatObservedOn } from "../../libs/observations";
import useOfflineData from "../../hooks/useOfflineData";
import { tapTime } from "../../libs/saveObservation";
import AiTag from "../ai/AiTag.jsx";
import NeedsSignalAlert from "../offline/NeedsSignalAlert.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";
import useConnectivity from "../../hooks/useConnectivity";

const touchSx = { width: 40, height: 40, "@media (pointer: coarse)": { width: 44, height: 44 } };

// A value saved on this phone and not sent yet, shaped like a server row (display copy only).
function unsentRow(item) {
  return {
    id: `phone-${item.id}`,
    clientId: item.id,
    unsent: true,
    valueText: item.valueText ?? "",
    observedOn: item.payload?.observedOn,
    source: item.payload?.source ?? "typed",
    note: item.payload?.note,
    createdAt: item.createdAt,
  };
}

function Row({ trait, obs, firstOfDay, confirming, clash, inUse, onEdit, onAskDelete, onKeep, onDelete, deleting }) {
  const value = obs.unsent ? obs.valueText : formatObservationValue(trait, obs);
  const date = formatObservedOn(obs.observedOn);
  if (confirming) {
    return (
      <Box role="group" aria-label={`Delete ${trait.name} of ${date}?`} sx={{ display: "flex", gap: 1, alignItems: "center", py: 1, flexWrap: "wrap" }}>
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, width: 64, flex: "none" }}>
          {firstOfDay ? date : null}
        </Typography>
        <Box sx={{ flex: 1, minWidth: 120 }}>
          <Typography sx={{ fontWeight: 700 }}>Delete this observation?</Typography>
          <Typography variant="body2" color="text.secondary">
            {value} on {date}. You can undo for a few seconds.
          </Typography>
        </Box>
        <Button autoFocus onClick={onKeep} sx={{ minHeight: 44 }}>
          Keep
        </Button>
        <NeedsSignalButton color="error" variant="contained" onClick={onDelete} disabled={deleting} sx={{ minHeight: 44 }}>
          Delete
        </NeedsSignalButton>
      </Box>
    );
  }
  const measured = obs.source === "measured";
  // An AI value is decided with Accept / Change / Reject in the trait row, never edited or deleted from here.
  const ai = obs.source === "ai_suggested";
  const aiPending = ai && obs.confirmed === false;
  const tapped = clash && obs.createdAt ? `Tapped ${tapTime(obs.createdAt)}` : null;
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "64px 1fr auto", gap: 1, alignItems: "center", py: 0.75 }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
        {firstOfDay ? date : <span aria-hidden="true" />}
      </Typography>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
          {firstOfDay ? null : <Box component="span" sx={visuallyHidden}>{date}: </Box>}
          {value}
        </Typography>
        <Box sx={{ display: "flex", gap: 0.75, alignItems: "center", flexWrap: "wrap", color: "text.secondary", fontSize: 12 }}>
          {obs.unsent && (
            <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
              <SmartphoneOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />
              On this phone, not yet sent
            </Box>
          )}
          {tapped && <span>{tapped}</span>}
          {inUse && <Chip size="small" variant="outlined" label="In use" sx={{ height: 20 }} />}
          {ai ? (
            aiPending ? (
              <AiTag />
            ) : (
              <AiTag label="AI, accepted by you" solid />
            )
          ) : (
            <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
              {measured ? <StraightenIcon sx={{ fontSize: 14 }} aria-hidden="true" /> : <EditOutlinedIcon sx={{ fontSize: 14 }} aria-hidden="true" />}
              {measured ? "Measured" : "Typed"}
            </Box>
          )}
          {!ai && obs.confirmed === false && <Chip size="small" color="warning" variant="outlined" label="Unconfirmed" sx={{ height: 20 }} />}
        </Box>
        {obs.note && (
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {obs.note}
          </Typography>
        )}
      </Box>
      <Box sx={{ display: "flex" }}>
        {!obs.unsent && !aiPending && <><IconButton onClick={() => onEdit(obs)} aria-label={`Edit ${trait.name} of ${date}`} sx={touchSx}>
          <EditOutlinedIcon fontSize="small" />
        </IconButton>
        <IconButton data-delete-for={obs.id} onClick={() => onAskDelete(obs)} aria-label={`Delete ${trait.name} of ${date}`} sx={touchSx}>
          <DeleteOutlineIcon fontSize="small" />
        </IconButton></>}
      </Box>
    </Box>
  );
}

// One trait's observations on one plant, newest first, loaded a page at a time.
// `version` changes whenever something was saved, edited or deleted, so the
// list starts again from page 1. `hidden` suppresses the empty line while a
// form is open.
export default function ObservationHistory({ userId, projectId, plantId, trait, version, hidden, editingId = null, onEdit, onDelete, onGone }) {
  const [state, setState] = useState({ items: [], page: 0, totalCount: 0, status: "loading" });
  const [confirmId, setConfirmId] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const token = useRef(0);
  const rootRef = useRef(null);
  const goneRef = useRef(onGone);
  goneRef.current = onGone;

  const load = useCallback(
    async (page, append) => {
      const mine = ++token.current;
      setState((s) => ({ ...s, status: append ? "more" : s.items.length ? "refreshing" : "loading" }));
      try {
        const result = await getObservations(userId, projectId, plantId, { traitId: trait.id, page, pageSize: HISTORY_PAGE_SIZE });
        if (mine !== token.current) return;
        setState((s) => ({
          items: append ? [...s.items, ...(result.items ?? [])] : result.items ?? [],
          page: result.page ?? page,
          totalCount: result.totalCount ?? 0,
          status: "ready",
          noSignal: false,
        }));
      } catch (err) {
        if (mine !== token.current) return;
        if (err?.response?.status === 404) goneRef.current?.();
        // No answer, or a gateway / server that is down (5xx): a signal problem, not a verdict on the data.
        const status = err?.response?.status;
        setState((s) => ({ ...s, status: "error", noSignal: !status || status >= 500 }));
      }
    },
    [userId, projectId, plantId, trait.id]
  );

  useEffect(() => {
    load(1, false);
    return () => {
      token.current += 1;
    };
  }, [load, version]);

  const { items, status, totalCount, page, noSignal } = state;

  // The list could not load for want of signal: ask again by itself when the connection comes back.
  const { status: signal } = useConnectivity();
  const retryable = status === "error" && noSignal;
  const prevSignal = useRef(signal);
  useEffect(() => {
    const was = prevSignal.current;
    prevSignal.current = signal;
    // Only when the connection comes back, so a server that keeps failing cannot start a loop.
    if (retryable && signal === "online" && was !== "online") load(1, false);
  }, [retryable, signal, load]);
  const remaining = totalCount - items.length;

  // Values saved on this phone and not sent yet sit among the server's rows. A row and its server twin
  // are one row (matched by the client id the value was saved with).
  const { items: queued } = useOfflineData();
  const merged = useMemo(() => {
    const sentIds = new Set(items.map((o) => o.clientId).filter(Boolean));
    const unsent = queued
      .filter((i) => i.kind === "observation" && i.status !== "attention" && i.projectId === projectId && i.plantId === plantId && Number(i.payload?.traitId) === trait.id && !sentIds.has(i.id))
      .map(unsentRow)
      .reverse(); // the one tapped last first
    return [...unsent, ...items].sort((a, b) => String(b.observedOn ?? "").localeCompare(String(a.observedOn ?? "")));
  }, [queued, items, projectId, plantId, trait.id]);
  const unsentCount = merged.length - items.length;

  if (status === "loading" && unsentCount === 0) return <LinearProgress aria-label={`Loading ${trait.name} history`} />;
  if (status === "error" && noSignal && items.length === 0 && unsentCount === 0) {
    return <NeedsSignalAlert what="The history" onRetry={() => load(1, false)} />;
  }
  if (status === "error" && items.length === 0 && unsentCount === 0) {
    return (
      <Alert severity="error" action={<Button color="inherit" onClick={() => load(1, false)} sx={{ minHeight: 44 }}>Retry</Button>}>
        Could not load the history. Check your connection and try again.
      </Alert>
    );
  }
  if (merged.length === 0) {
    return hidden ? null : <Typography variant="body2" color="text.secondary">Nothing recorded for this plant yet.</Typography>;
  }
  // The row being edited sits in the form above, so it is left out here.
  const shownItems = editingId === null ? merged : merged.filter((o) => o.id !== editingId);
  // Same plant, trait and day twice or more: both are kept, the one tapped last is in use (first of its day here).
  const perDay = new Map();
  shownItems.forEach((o) => perDay.set(o.observedOn, (perDay.get(o.observedOn) ?? 0) + 1));
  // Keep focus inside the card when the row it was on turns into the confirm, or goes away.
  const focusSoon = (find) => setTimeout(() => find()?.focus(), 0);
  return (
    <Box ref={rootRef} aria-busy={status === "refreshing" || status === "more"}>
      <Box component="ul" aria-label={`History of ${trait.name}, newest first`} sx={{ listStyle: "none", m: 0, p: 0 }}>
        {shownItems.map((obs, i) => {
          const first = i === 0 || shownItems[i - 1].observedOn !== obs.observedOn;
          const confirming = confirmId === obs.id;
          const clash = (perDay.get(obs.observedOn) ?? 0) >= 2;
          return (
            <Box component="li" key={obs.id} sx={{ borderBottom: 1, borderColor: "divider", "&:last-child": { borderBottom: 0 } }}>
              <Row
                trait={trait}
                obs={obs}
                firstOfDay={first}
                clash={clash}
                inUse={clash && first}
                confirming={confirming}
                deleting={deleting}
                onEdit={(o) => onEdit(o)}
                onAskDelete={(o) => setConfirmId(o.id)}
                onKeep={() => {
                  setConfirmId(null);
                  focusSoon(() => rootRef.current?.querySelector(`[data-delete-for="${obs.id}"]`));
                }}
                onDelete={async () => {
                  setDeleting(true);
                  try {
                    await onDelete(obs);
                  } finally {
                    setDeleting(false);
                    setConfirmId(null);
                    focusSoon(() => rootRef.current?.closest('[id^="trait-panel-"]')?.querySelector("[data-add-for]"));
                  }
                }}
              />
            </Box>
          );
        })}
      </Box>
      {status === "error" && noSignal && <NeedsSignalAlert what="The history" onRetry={() => load(1, false)} sx={{ mt: 1 }} />}
      {status === "error" && !noSignal && (
        <Alert severity="error" sx={{ mt: 1 }} action={<Button color="inherit" onClick={() => load(1, false)} sx={{ minHeight: 44 }}>Retry</Button>}>
          Could not refresh the history.
        </Alert>
      )}
      {remaining > 0 && (
        <Button onClick={() => load(page + 1, true)} disabled={status === "more"} sx={{ minHeight: 44 }}>
          {status === "more" ? "Loading…" : `Show ${Math.min(remaining, HISTORY_PAGE_SIZE)} more (${remaining} older)`}
        </Button>
      )}
    </Box>
  );
}
