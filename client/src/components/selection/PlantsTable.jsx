import React, { useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import NotesIcon from "@mui/icons-material/Notes";
import NotesOutlinedIcon from "@mui/icons-material/NotesOutlined";
import RemoveCircleOutlineIcon from "@mui/icons-material/RemoveCircleOutline";
import { MAX_TRAIT_COLUMNS, ROWS_PER_PAGE, decisionDate, decisionLabel, roundScore, scoredTraits } from "../../libs/selection";
import { decisionEdgeSx, srOnlySx } from "../../styles/selectionStyle";
import DecisionButtons from "./DecisionButtons.jsx";
import NoteEditor from "./NoteEditor.jsx";
import { CutReasons, DecisionChip, MissingChip, NewDataChip, RankBadge, ReviewBlock, RowStatus } from "./parts.jsx";
import ScoreBar from "./ScoreBar.jsx";
import ScoreInfoButton from "./ScoreInfoButton.jsx";
import WhyScore from "./WhyScore.jsx";

const TICK = 56;
const RANK = 72;
const selectedTint = (theme) => `linear-gradient(${theme.palette.action.selected}, ${theme.palette.action.selected})`;

function Th({ left, children, sx }) {
  return (
    <TableCell sx={{ position: "sticky", top: 0, zIndex: left === undefined ? 2 : 3, bgcolor: "background.paper", fontWeight: 700, whiteSpace: "nowrap", ...(left === undefined ? {} : { left }), ...sx }}>
      {children}
    </TableCell>
  );
}

function Row({ item, ranking, units, traitCols, manual, cutTab, state, selected, colSpan, onToggle, onDecide, onClear, onSaveNote, onReview, onRetry, onDismiss }) {
  const [open, setOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const noteButton = useRef(null);
  const decision = item.decision;
  const current = decision?.decision ?? null;
  const busy = state?.status === "saving";
  const score = manual || cutTab ? null : roundScore(item.score);
  const detailId = `details-${item.plantId}`;

  const stick = (left, extra = {}) => ({
    position: "sticky",
    left,
    zIndex: 1,
    bgcolor: "background.paper",
    backgroundImage: selected ? selectedTint : "none",
    ...extra,
  });

  // K, M, D and C act only while focus is inside the row, never in a text field.
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target.isContentEditable) return;
    const key = e.key.toLowerCase();
    const map = { k: "keep", m: "maybe", d: "discard" };
    if (map[key]) {
      if (current !== map[key] && !busy) onDecide(item, map[key]);
    } else if (key === "c" && current && !busy) {
      onClear(item);
    }
  };

  const saveNote = async (text) => {
    const ok = await onSaveNote(item, text);
    if (ok) {
      setNoteOpen(false);
      noteButton.current?.focus();
    }
  };

  return (
    <>
      <TableRow
        hover
        selected={selected}
        onKeyDown={onKeyDown}
        sx={{ "& > td": { verticalAlign: "middle" }, height: 64 }}
      >
        <TableCell padding="none" sx={[stick(0, { width: TICK, minWidth: TICK }), decisionEdgeSx(current)]}>
          <Checkbox checked={selected} onChange={() => onToggle(item.plantId)} inputProps={{ "aria-label": `Select ${item.tag}` }} sx={{ width: 44, height: 44, m: "6px" }} />
        </TableCell>
        <TableCell sx={stick(TICK, { width: RANK, minWidth: RANK })}>
          {cutTab ? <RankBadge cut /> : manual || item.rank == null ? <Typography color="text.secondary" aria-label="No rank">–</Typography> : <Typography sx={{ fontWeight: 700 }}>{`#${item.rank}`}</Typography>}
        </TableCell>
        <TableCell sx={stick(TICK + RANK, { minWidth: 168, maxWidth: 240, boxShadow: (t) => `1px 0 0 ${t.palette.divider}` })}>
          <Typography title={item.tag} sx={{ fontWeight: 700, overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
            {item.tag}
          </Typography>
          {(item.incomplete || decision?.rankingChanged || current) && (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
              {item.incomplete && <MissingChip missing={item.missing} />}
              <DecisionChip decision={decision} />
              {decision?.rankingChanged && <NewDataChip />}
            </Box>
          )}
        </TableCell>
        {cutTab ? (
          <TableCell sx={{ minWidth: 260 }}>
            <CutReasons item={item} />
          </TableCell>
        ) : (
          <>
            <TableCell sx={{ minWidth: 120 }}>
              {score === null ? <Typography color="text.secondary" aria-label="No score">–</Typography> : <ScoreBar name="Score" score={score} width={64} numberSx={{ fontWeight: 700 }} />}
            </TableCell>
            {traitCols.map((t) => {
              const c = item.contributions.find((x) => x.traitId === t.traitId);
              return (
                <TableCell key={t.traitId} sx={{ minWidth: 96 }}>
                  {manual ? <Typography color="text.secondary">–</Typography> : <ScoreBar name={t.name} score={c ? roundScore(c.score) : null} width={48} numberSx={{ fontSize: 12 }} />}
                </TableCell>
              );
            })}
          </>
        )}
        <TableCell sx={{ minWidth: 300 }}>
          <DecisionButtons tag={item.tag} current={current} saving={busy ? state.decision : null} roving compact onPick={(d) => onDecide(item, d)} />
          <RowStatus state={state} item={item} onRetry={onRetry} onDismiss={onDismiss} />
        </TableCell>
        <TableCell padding="none" align="center">
          <Tooltip title={decision?.note ? decision.note.slice(0, 120) : ""}>
            <span>
              <IconButton
                ref={noteButton}
                disabled={!current}
                aria-label={`Edit note for ${item.tag}`}
                onClick={() => {
                  setOpen(true);
                  setNoteOpen(true);
                }}
                sx={{ width: 44, height: 44 }}
              >
                {decision?.note ? <NotesIcon /> : <NotesOutlinedIcon />}
              </IconButton>
            </span>
          </Tooltip>
        </TableCell>
        <TableCell padding="none" align="center">
          <IconButton
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            aria-label={cutTab ? `Why it was cut for ${item.tag}` : `Why this score for ${item.tag}`}
            onClick={() => setOpen((o) => !o)}
            sx={{ width: 44, height: 44 }}
          >
            <ExpandMoreIcon sx={{ transform: open ? "rotate(180deg)" : "none" }} />
          </IconButton>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow id={detailId} onKeyDown={onKeyDown}>
          <TableCell colSpan={colSpan} sx={{ bgcolor: "action.hover" }}>
            <Box sx={{ display: "grid", gridTemplateColumns: { sm: "1fr", lg: "1fr 1fr" }, gap: 3, maxWidth: 1000 }}>
              <Box>
                <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>{cutTab ? "Why it was cut" : "Why this score"}</Typography>
                {manual && !cutTab ? <Typography variant="body2" color="text.secondary">No targets are ranking these plants yet.</Typography> : <WhyScore item={item} ranking={ranking} units={units} cut={cutTab} />}
              </Box>
              <Box sx={{ display: "grid", gap: 1.5, alignContent: "start" }}>
                {decision && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                    <Typography variant="body2">{`Decided ${decisionLabel(current)} on ${decisionDate(decision.decidedAt)}`}</Typography>
                    <Button size="small" disabled={busy} startIcon={<RemoveCircleOutlineIcon />} onClick={() => onClear(item)} sx={{ minHeight: 44 }}>
                      Clear decision
                    </Button>
                  </Box>
                )}
                {noteOpen ? (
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
                ) : (
                  current && (
                    <Box sx={{ display: "flex", gap: 1, alignItems: "flex-start", flexWrap: "wrap" }}>
                      {decision.note && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere", flex: 1, minWidth: 200 }}>{decision.note}</Typography>}
                      <Button size="small" startIcon={<NotesOutlinedIcon />} onClick={() => setNoteOpen(true)} sx={{ minHeight: 44 }}>
                        {decision.note ? "Edit note" : "Add note"}
                      </Button>
                    </Box>
                  )
                )}
                <ReviewBlock item={item} busy={busy} onReview={onReview} />
              </Box>
            </Box>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

export default function PlantsTable({
  items, ranking, units, manual, cutTab, rowStates, selected, onToggle, onToggleAll,
  page, rowsPerPage, total, onPage, onRowsPerPage, busy, ...handlers
}) {
  const traitCols = cutTab || manual ? [] : scoredTraits(ranking).slice(0, MAX_TRAIT_COLUMNS);
  const colSpan = 3 + (cutTab ? 1 : 1 + traitCols.length) + 3;
  const allTicked = items.length > 0 && items.every((i) => selected.has(i.plantId));
  const someTicked = items.some((i) => selected.has(i.plantId));

  return (
    <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden", minWidth: 0 }}>
      <TableContainer sx={{ overflowX: "auto", maxWidth: "100%", scrollPaddingLeft: `${TICK + RANK + 168}px`, opacity: busy ? 0.6 : 1 }} aria-busy={busy}>
        <Table size="small" sx={{ minWidth: 900 }}>
          <caption style={srOnlySx}>Plants ranked against your targets</caption>
          <TableHead>
            <TableRow>
              <TableCell padding="none" sx={{ position: "sticky", top: 0, left: 0, zIndex: 3, bgcolor: "background.paper", width: TICK }}>
                <Checkbox
                  checked={allTicked}
                  indeterminate={someTicked && !allTicked}
                  onChange={(e) => onToggleAll(e.target.checked)}
                  inputProps={{ "aria-label": "Select all plants on this page" }}
                  sx={{ width: 44, height: 44, m: "6px" }}
                />
              </TableCell>
              <Th left={TICK}>Rank</Th>
              <Th left={TICK + RANK}>Plant</Th>
              {cutTab ? (
                <Th>Why it was cut</Th>
              ) : (
                <>
                  <Th>
                    <Box sx={{ display: "flex", alignItems: "center" }}>
                      Score
                      <ScoreInfoButton />
                    </Box>
                  </Th>
                  {traitCols.map((t) => (
                    <Th key={t.traitId}>
                      <Box component="span" title={t.name} sx={{ display: "block", maxWidth: 110, overflow: "hidden", textOverflow: "ellipsis", fontSize: 12 }}>{t.name}</Box>
                    </Th>
                  ))}
                </>
              )}
              <Th>Decision</Th>
              <Th>Note</Th>
              <Th><span style={srOnlySx}>Details</span></Th>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((item) => (
              <Row
                key={item.plantId}
                item={item}
                ranking={ranking}
                units={units}
                traitCols={traitCols}
                manual={manual}
                cutTab={cutTab}
                state={rowStates[item.plantId]}
                selected={selected.has(item.plantId)}
                colSpan={colSpan}
                onToggle={onToggle}
                {...handlers}
              />
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination
        component="div"
        count={total}
        page={Math.max(0, page - 1)}
        rowsPerPage={rowsPerPage}
        rowsPerPageOptions={ROWS_PER_PAGE}
        labelRowsPerPage="Rows per page"
        labelDisplayedRows={({ from, to, count }) => `${from} to ${to} of ${count}`}
        onPageChange={(e, p) => onPage(p + 1)}
        onRowsPerPageChange={(e) => onRowsPerPage(Number(e.target.value))}
        sx={{ "& .MuiTablePagination-actions button": { width: 44, height: 44 }, "& .MuiTablePagination-select": { minHeight: 44, display: "flex", alignItems: "center" } }}
      />
    </Paper>
  );
}
