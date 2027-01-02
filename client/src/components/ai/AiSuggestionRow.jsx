import React, { useEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import HelpOutlineIcon from "@mui/icons-material/HelpOutline";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";
import { sortedOptions, formatObservationValue } from "../../libs/observations";
import { focusRing } from "../../styles/offlineStyle";
import AiConfidence from "./AiConfidence.jsx";
import AiTag from "./AiTag.jsx";
import { usePlantAi } from "./PlantAiProvider.jsx";

const btn = { minHeight: 44, minWidth: 44, ...focusRing };

function choicesFor(trait) {
  if (trait.type === "boolean") return [{ key: "yes", id: true, label: "Yes" }, { key: "no", id: false, label: "No" }];
  return sortedOptions(trait).map((o) => ({ key: String(o.id), id: o.id, label: o.label }));
}

function Changer({ trait, obs, busy, onSave, onCancel }) {
  const choices = choicesFor(trait);
  const current = choices.find((c) => c.label === formatObservationValue(trait, obs) || c.id === obs.optionId || c.id === obs.value);
  const [picked, setPicked] = useState(current?.key ?? null);
  const labelId = `ai-change-${trait.id}`;
  const chosen = choices.find((c) => c.key === picked);
  const groupRef = useRef(null);
  // Opening the picker puts the cursor on the chosen option.
  useEffect(() => {
    const el = groupRef.current?.querySelector('[aria-pressed="true"]') ?? groupRef.current?.querySelector("button");
    el?.focus();
  }, []);
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography id={labelId} variant="body2" sx={{ fontWeight: 600 }}>
        Choose the right value
      </Typography>
      <Box ref={groupRef} role="group" aria-labelledby={labelId} sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        {choices.map((c) => (
          <Chip
            key={c.key}
            component="button"
            type="button"
            aria-pressed={picked === c.key}
            label={c.label}
            variant={picked === c.key ? "filled" : "outlined"}
            onClick={() => setPicked(c.key)}
            icon={picked === c.key ? <CheckIcon /> : undefined}
            sx={{ minHeight: 44, borderRadius: 22, px: 0.5, cursor: "pointer", ...focusRing }}
          />
        ))}
      </Box>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <NeedsSignalButton variant="contained" caption={false} disabled={!chosen || busy} onClick={() => onSave(chosen)} sx={btn}>
          Save this value
        </NeedsSignalButton>
        <Button onClick={onCancel} disabled={busy} sx={btn}>
          Cancel
        </Button>
      </Box>
    </Box>
  );
}

// Children show only while no AI suggestion waits for this trait (so "No observations yet" does not sit next to one).
export function IfNoSuggestion({ trait, children }) {
  const ai = usePlantAi();
  return ai?.pendingByTrait[trait.id] ? null : children;
}

// The AI's suggestion for one trait, inside that trait's row: the value, the tag, the confidence, the one-line
// reason and Accept / Change / Reject. What the model wrote (the reason) is shown as plain text only.
// For a trait the AI could not judge it says so and offers to score it by hand.
export default function AiSuggestionRow({ trait, onScoreSelf }) {
  const ai = usePlantAi();
  const [changing, setChanging] = useState(false);
  const acceptRef = useRef(null);
  const changeRef = useRef(null);
  const lineRef = useRef(null);
  const backToChange = useRef(false);
  const req = ai?.focusReq;
  const clearFocus = ai?.clearFocus;
  // Where the cursor goes after an action, so a keyboard or screen reader user is never left on a button that vanished.
  useEffect(() => {
    if (!req || req.traitId !== trait.id) return;
    const el = req.kind === "accept" ? acceptRef.current : req.kind === "line" ? lineRef.current : null;
    if (el) {
      el.focus();
      clearFocus();
    }
  });
  useEffect(() => {
    if (!changing && backToChange.current) {
      backToChange.current = false;
      changeRef.current?.focus();
    }
  }, [changing]);
  if (!ai || !trait.aiSuggest) return null;
  const obs = ai.pendingByTrait[trait.id];
  const decision = ai.decisions[trait.id];
  const error = ai.rowErrors[trait.id];
  const busy = Boolean(ai.busy[trait.id]);
  const errorLine = error ? (
    <Typography role="alert" variant="body2" color="error">
      {error}
    </Typography>
  ) : null;

  if (decision) {
    if (decision.kind === "rejected") {
      return (
        <Box sx={rowSx}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <Chip size="small" variant="outlined" icon={<CloseIcon />} label="Rejected. Nothing saved." />
            {decision.undoable && (
              <Button autoFocus onClick={() => ai.undoReject(trait)} sx={btn}>
                Undo
              </Button>
            )}
          </Box>
        </Box>
      );
    }
    return (
      <Box sx={rowSx}>
        <Box ref={lineRef} tabIndex={-1} sx={{ outline: "none", "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 }, justifySelf: "start" }}>
          <Chip size="small" variant="outlined" icon={<CheckIcon />} label={`${decision.kind === "accepted" ? "You accepted" : "You set"}: ${decision.label}`} />
        </Box>
        {errorLine}
      </Box>
    );
  }

  if (obs) {
    const value = formatObservationValue(trait, obs);
    return (
      <Box sx={rowSx} data-testid={`ai-suggestion-${trait.id}`}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <AiTag />
          <AiConfidence value={obs.aiConfidence} />
        </Box>
        <Typography sx={{ fontWeight: 700, fontSize: "1.0625rem", overflowWrap: "anywhere" }}>{value}</Typography>
        {obs.aiReason ? (
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {obs.aiReason}
          </Typography>
        ) : null}
        {changing ? (
          <Changer
            trait={trait}
            obs={obs}
            busy={busy}
            onCancel={() => {
              backToChange.current = true;
              setChanging(false);
            }}
            onSave={async (choice) => {
              if (await ai.change(trait, obs, choice.id, choice.label)) setChanging(false);
            }}
          />
        ) : (
          <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
            <NeedsSignalButton ref={acceptRef} variant="contained" caption={false} disabled={busy} startIcon={<CheckIcon />} onClick={() => ai.accept(trait, obs)} aria-label={`Accept ${trait.name}: ${value}`} sx={btn}>
              Accept
            </NeedsSignalButton>
            <Button ref={changeRef} variant="outlined" disabled={busy} startIcon={<EditOutlinedIcon />} onClick={() => setChanging(true)} aria-label={`Change ${trait.name}`} sx={btn}>
              Change
            </Button>
            <Button variant="outlined" color="error" disabled={busy} startIcon={<CloseIcon />} onClick={() => ai.reject(trait, obs)} aria-label={`Reject ${trait.name}`} sx={btn}>
              Reject
            </Button>
          </Box>
        )}
        {errorLine}
      </Box>
    );
  }

  if (ai.cantTell(trait)) {
    return (
      <Box sx={rowSx}>
        <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
          <HelpOutlineIcon fontSize="small" aria-hidden="true" sx={{ color: "text.secondary", mt: 0.25 }} />
          <Box>
            <Typography variant="body2" color="text.secondary">
              <b>Can’t tell</b> from these photos. Nothing was saved.
            </Typography>
            <Button onClick={onScoreSelf} sx={{ ...btn, px: 0, justifyContent: "flex-start" }}>
              Score it yourself
            </Button>
          </Box>
        </Box>
      </Box>
    );
  }
  return null;
}

const rowSx = { borderTop: 1, borderColor: "divider", px: 1.5, py: 1.25, display: "grid", gap: 1 };
