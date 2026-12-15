import React, { useEffect, useRef, useState } from "react";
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
import { CutReasons, MissingChip, NewDataChip, RankBadge, ReviewBlock, RowStatus } from "./parts.jsx";
import ScoreBar from "./ScoreBar.jsx";
import ScoreInfoButton from "./ScoreInfoButton.jsx";
import WhyScore from "./WhyScore.jsx";
import { CoverThumb } from "../photos/PhotoThumb.jsx";

const TICK = 48;
const RANK = 56;
const PHOTO = 56; // the spec's 56 px column: a 40 px thumbnail with 8 px each side
const PLANT = 150;
const COL = 88; // one per-trait column
const FIXED = TICK + RANK + PHOTO + 200 + 120 + 104 + 250; // everything but the trait columns
const tint = (color) => `linear-gradient(${color}, ${color})`;
const selectedTint = (theme) => tint(theme.palette.action.selected);
const hoverTint = (theme) => tint(theme.palette.action.hover);

// The width of the scroll container, so the per-trait columns that fit are shown
// and the details row can be sized to what is on screen. 0 when unknown.
function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

function Th({ left, right, children, sx }) {
  const stuck = left !== undefined || right !== undefined;
  return (
    <TableCell sx={{ position: "sticky", top: 0, zIndex: stuck ? 3 : 2, bgcolor: "background.paper", fontWeight: 700, whiteSpace: "nowrap", px: 1, ...(left === undefined ? {} : { left }), ...(right === undefined ? {} : { right }), ...sx }}>
      {children}
    </TableCell>
  );
}

function Row({ item, ranking, units, traitCols, manual, cutTab, state, selected, colSpan, detailWidth, onToggle, onDecide, onClear, onSaveNote, onReview, onRetry, onDismiss }) {
  const [open, setOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const noteButton = useRef(null);
  const groupRef = useRef(null);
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
    "tr:hover > &": { backgroundImage: selected ? selectedTint : hoverTint },
    ...extra,
  });

  const clearAndFocus = async () => {
    const ok = await onClear(item);
    if (ok) groupRef.current?.querySelector("button")?.focus();
  };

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
      clearAndFocus();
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
          <Checkbox checked={selected} onChange={() => onToggle(item.plantId)} inputProps={{ "aria-label": `Select ${item.tag}` }} sx={{ width: 44, height: 44, m: "2px" }} />
        </TableCell>
        <TableCell sx={stick(TICK, { width: RANK, minWidth: RANK })}>
          {cutTab ? <RankBadge cut /> : manual || item.rank == null ? <Typography color="text.secondary" aria-label="No rank">–</Typography> : <Typography sx={{ fontWeight: 700 }}>{`#${item.rank}`}</Typography>}
        </TableCell>
        <TableCell sx={stick(TICK + RANK, { width: PHOTO, minWidth: PHOTO, px: 1 })}>
          <CoverThumb plant={item} size={40} radius={1} badge={10} tableCell />
        </TableCell>
        <TableCell sx={stick(TICK + RANK + PHOTO, { minWidth: PLANT, maxWidth: 200, boxShadow: (t) => `1px 0 0 ${t.palette.divider}` })}>
          <Typography title={item.tag} sx={{ fontWeight: 700, overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
            {item.tag}
          </Typography>
          {((item.incomplete && !manual) || decision?.rankingChanged) && (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 0.5 }}>
              {item.incomplete && !manual && <MissingChip missing={item.missing} />}
              {decision?.rankingChanged && <NewDataChip />}
            </Box>
          )}
        </TableCell>
        {cutTab ? (
          <TableCell sx={{ minWidth: 220 }}>
            <CutReasons item={item} />
          </TableCell>
        ) : (
          <>
            <TableCell sx={{ px: 1 }}>
              {score === null ? <Typography color="text.secondary" aria-label="No score">–</Typography> : <ScoreBar name="Score" score={score} width={40} numberSx={{ fontWeight: 700 }} />}
            </TableCell>
            {traitCols.map((t) => {
              const c = item.contributions.find((x) => x.traitId === t.traitId);
              return (
                <TableCell key={t.traitId} sx={{ px: 1 }}>
                  {manual ? <Typography color="text.secondary">–</Typography> : <ScoreBar name={t.name} score={c ? roundScore(c.score) : null} width={40} numberSx={{ fontSize: 12 }} />}
                </TableCell>
              );
            })}
          </>
        )}
        <TableCell padding="none" sx={{ whiteSpace: "nowrap" }}>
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
        <TableCell sx={stick(undefined, { left: undefined, right: 0, px: 1, boxShadow: (t) => `-1px 0 0 ${t.palette.divider}` })}>
          <Box ref={groupRef}>
            <DecisionButtons tag={item.tag} current={current} saving={busy ? state.decision : null} roving compact onPick={(d) => onDecide(item, d)} />
          </Box>
          <Box sx={{ minHeight: 24 }}>
            <RowStatus state={state} item={item} onRetry={onRetry} onDismiss={onDismiss} />
          </Box>
        </TableCell>
      </TableRow>
      {open && (
        <TableRow id={detailId} onKeyDown={onKeyDown}>
          <TableCell colSpan={colSpan} sx={{ bgcolor: "action.hover", p: 0 }}>
            <Box sx={{ position: "sticky", left: 0, width: detailWidth > 0 ? detailWidth : "100%", maxWidth: "100%", boxSizing: "border-box", p: 2, display: "grid", gridTemplateColumns: { sm: "1fr", lg: "1fr 1fr" }, gap: 3 }}>
              <Box>
                <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>{cutTab ? "Why it was cut" : "Why this score"}</Typography>
                {manual && !cutTab ? <Typography variant="body2" color="text.secondary">No targets are ranking these plants yet.</Typography> : <WhyScore item={item} ranking={ranking} units={units} cut={cutTab} />}
              </Box>
              <Box sx={{ display: "grid", gap: 1.5, alignContent: "start" }}>
                {decision && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                    <Typography variant="body2">{`Decided ${decisionLabel(current)} on ${decisionDate(decision.decidedAt)}`}</Typography>
                    <Button size="small" disabled={busy} startIcon={<RemoveCircleOutlineIcon />} onClick={clearAndFocus} sx={{ minHeight: 44 }}>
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
  const containerRef = useRef(null);
  const width = useWidth(containerRef);
  // As many per-trait columns as fit without a sideways scroll; the rest are in the details row.
  const fit = width > 0 ? Math.max(0, Math.min(MAX_TRAIT_COLUMNS, Math.floor((width - FIXED) / COL))) : MAX_TRAIT_COLUMNS;
  const traitCols = cutTab || manual ? [] : scoredTraits(ranking).slice(0, fit);
  const colSpan = 4 + (cutTab ? 1 : 1 + traitCols.length) + 2;
  const allTicked = items.length > 0 && items.every((i) => selected.has(i.plantId));
  const someTicked = items.some((i) => selected.has(i.plantId));

  return (
    <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden", minWidth: 0 }}>
      <TableContainer ref={containerRef} sx={{ overflowX: "auto", maxWidth: "100%", scrollPaddingLeft: `${TICK + RANK + PHOTO + PLANT}px`, scrollPaddingRight: "250px", opacity: busy ? 0.6 : 1 }} aria-busy={busy}>
        <Table size="small">
          <caption style={srOnlySx}>Plants ranked against your targets</caption>
          <TableHead>
            <TableRow>
              <TableCell padding="none" sx={{ position: "sticky", top: 0, left: 0, zIndex: 3, bgcolor: "background.paper", width: TICK }}>
                <Checkbox
                  checked={allTicked}
                  indeterminate={someTicked && !allTicked}
                  onChange={(e) => onToggleAll(e.target.checked)}
                  inputProps={{ "aria-label": "Select all plants on this page" }}
                  sx={{ width: 44, height: 44, m: "2px" }}
                />
              </TableCell>
              <Th left={TICK} sx={{ minWidth: RANK }}>Rank</Th>
              <Th left={TICK + RANK} sx={{ minWidth: PHOTO }}>Photo</Th>
              <Th left={TICK + RANK + PHOTO}>Plant</Th>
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
                      <Box component="span" title={t.name} sx={{ display: "block", maxWidth: 80, overflow: "hidden", textOverflow: "ellipsis", fontSize: 12 }}>{t.name}</Box>
                    </Th>
                  ))}
                </>
              )}
              <Th><span style={srOnlySx}>Note and details</span></Th>
              <Th right={0}>Decision</Th>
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
                detailWidth={width}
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
