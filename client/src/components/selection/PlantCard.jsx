import React, { useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Collapse from "@mui/material/Collapse";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import NotesIcon from "@mui/icons-material/Notes";
import NotesOutlinedIcon from "@mui/icons-material/NotesOutlined";
import RemoveCircleOutlineIcon from "@mui/icons-material/RemoveCircleOutline";
import { roundScore } from "../../libs/selection";
import { decisionEdgeSx } from "../../styles/selectionStyle";
import DecisionButtons from "./DecisionButtons.jsx";
import NoteEditor from "./NoteEditor.jsx";
import { CutReasons, DecisionChip, MissingChip, NewDataChip, RankBadge, ReviewBlock, RowStatus } from "./parts.jsx";
import WhyScore from "./WhyScore.jsx";
import { CoverThumb } from "../photos/PhotoThumb.jsx";

// One plant on a phone: rank, tag, score, the three decision buttons and the
// details behind "Why this score".
export default function PlantCard({ item, ranking, units, manual, cutTab, state, onDecide, onClear, onSaveNote, onReview, onRetry, onDismiss }) {
  const [whyOpen, setWhyOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const groupRef = useRef(null);
  const noteButton = useRef(null);
  const decision = item.decision;
  const current = decision?.decision ?? null;
  const busy = state?.status === "saving";
  const score = manual || cutTab ? null : roundScore(item.score);
  const showRank = !manual && (cutTab || item.rank != null);
  const id = `plant-${item.plantId}`;
  const whyId = `why-${item.plantId}`;

  const saveNote = async (text) => {
    const ok = await onSaveNote(item, text);
    if (ok) {
      setNoteOpen(false);
      noteButton.current?.focus();
    }
  };

  return (
    <Paper
      component="li"
      variant="outlined"
      id={id}
      tabIndex={-1}
      sx={[{ borderRadius: 3, p: 1.5, listStyle: "none", display: "grid", gap: 1.5, minWidth: 0, outline: "none" }, decisionEdgeSx(current)]}
    >
      <Box component="article" aria-labelledby={`${id}-tag`} sx={{ display: "grid", gap: 1.5, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
          {showRank && <RankBadge rank={item.rank} cut={cutTab} />}
          <CoverThumb plant={item} size={56} radius={2} badge={11} />
          <Typography id={`${id}-tag`} component="h3" variant="subtitle1" title={item.tag} sx={{ fontWeight: 700, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
            {item.tag}
          </Typography>
          {score !== null ? (
            <Typography component="span" aria-label={`Score ${score} out of 100`} sx={{ whiteSpace: "nowrap" }}>
              <Box component="span" sx={{ fontWeight: 700, fontSize: 20 }}>{score}</Box>
              <Box component="span" sx={{ color: "text.secondary", fontSize: 12 }}>/100</Box>
            </Typography>
          ) : (
            <Typography component="span" aria-label="No score" color="text.secondary">–</Typography>
          )}
        </Box>

        {((item.incomplete && !manual) || decision) && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
            {item.incomplete && !manual && <MissingChip missing={item.missing} />}
            <DecisionChip decision={decision} />
            {decision?.rankingChanged && <NewDataChip />}
          </Box>
        )}

        {cutTab && (
          <Box sx={{ display: "grid", gap: 0.5 }}>
            <CutReasons item={item} />
            <Typography variant="body2" color="text.secondary">This plant was cut. You can still keep it.</Typography>
          </Box>
        )}

        <Box ref={groupRef}>
          <DecisionButtons tag={item.tag} current={current} saving={busy ? state.decision : null} onPick={(d) => onDecide(item, d)} />
        </Box>

        <RowStatus state={state} item={item} onRetry={onRetry} onDismiss={onDismiss} />

        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
          {(!manual || cutTab) && (
            <Button
              size="small"
              aria-expanded={whyOpen}
              aria-controls={whyId}
              endIcon={<ExpandMoreIcon sx={{ transform: whyOpen ? "rotate(180deg)" : "none" }} />}
              onClick={() => setWhyOpen((o) => !o)}
              sx={{ minHeight: 44 }}
            >
              {cutTab ? "Why it was cut" : "Why this score"}
            </Button>
          )}
          <Button
            ref={noteButton}
            size="small"
            disabled={!current}
            aria-describedby={current ? undefined : `${id}-note-help`}
            startIcon={<NotesOutlinedIcon />}
            onClick={() => setNoteOpen(true)}
            sx={{ minHeight: 44 }}
          >
            {decision?.note ? "Edit note" : "Add note"}
          </Button>
          {current && (
            <Button
              size="small"
              disabled={busy}
              startIcon={<RemoveCircleOutlineIcon />}
              onClick={async () => {
                const ok = await onClear(item);
                if (ok) groupRef.current?.querySelector("button")?.focus();
              }}
              sx={{ minHeight: 44 }}
            >
              Clear decision
            </Button>
          )}
        </Box>
        {!current && (
          <Typography id={`${id}-note-help`} variant="caption" color="text.secondary" sx={{ mt: -1 }}>
            Pick Keep, Maybe or Discard first, then add a note.
          </Typography>
        )}

        {decision?.note && !noteOpen && (
          <Button
            onClick={() => setNoteOpen(true)}
            aria-label={`Edit note: ${decision.note}`}
            startIcon={<NotesIcon fontSize="small" />}
            sx={{ justifyContent: "flex-start", textAlign: "left", color: "text.secondary", minHeight: 44, fontWeight: 400, alignItems: "flex-start" }}
          >
            <Box component="span" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>{decision.note}</Box>
          </Button>
        )}
        {noteOpen && (
          <NoteEditor
            initial={decision?.note ?? ""}
            busy={busy && state.action === "note"}
            error={state?.status === "error" && state.kind === "note" ? state.message : ""}
            onSave={saveNote}
            onCancel={() => {
              setNoteOpen(false);
              noteButton.current?.focus();
            }}
          />
        )}

        {(!manual || cutTab) && (
          <Collapse in={whyOpen} unmountOnExit id={whyId}>
            <WhyScore item={item} ranking={ranking} units={units} cut={cutTab} />
          </Collapse>
        )}

        <ReviewBlock item={item} busy={busy} onReview={onReview} />
      </Box>
    </Paper>
  );
}
