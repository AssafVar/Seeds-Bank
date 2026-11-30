import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Pagination from "@mui/material/Pagination";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import SeasonGantt from "../SeasonGantt.jsx";
import AttentionCard from "./AttentionCard.jsx";
import RecentWorkCard from "./RecentWorkCard.jsx";
import { boardCardSx } from "./boardStyles.js";

function BoardSkeleton() {
  return (
    <Box role="status" aria-label="Loading fields" sx={{ display: "grid", gap: 1.5, gridTemplateColumns: { xs: "minmax(0,1fr)", md: "minmax(0,1fr) 300px" } }}>
      <Skeleton variant="rounded" height={260} />
      <Box sx={{ display: { xs: "none", md: "grid" }, gap: 1.5, alignContent: "start" }}>
        <Skeleton variant="rounded" height={110} />
        <Skeleton variant="rounded" height={180} />
      </Box>
    </Box>
  );
}

// The season board layout shared by a project's Fields tab and /app/fields:
// the board on the left, what needs a look and the latest work on the right.
// On phones: what needs a look, then the board, then the latest work.
export default function FieldBoardView({
  state,
  rows,
  boardTitle,
  boardLabel,
  workTitle,
  showProject = false,
  page = 1,
  onPageChange,
  empty,
  today = new Date(),
}) {
  const { status, board, logs, retry } = state;
  if (status === "error") {
    return (
      <Alert
        severity="error"
        role="alert"
        action={
          <Button color="inherit" onClick={retry} sx={{ minHeight: 44 }}>
            Retry
          </Button>
        }
      >
        Could not load fields. Check your connection and try again. Nothing was changed.
      </Alert>
    );
  }
  if (!board) return <BoardSkeleton />;
  if (board.totalCount === 0) return empty;

  const totalPages = Math.max(1, board.totalPages || 1);
  return (
    <Box
      aria-busy={status === "loading"}
      sx={{
        display: "grid",
        gap: 1.5,
        alignItems: "start",
        gridTemplateColumns: { xs: "minmax(0,1fr)", md: "minmax(0,1fr) 300px" },
        gridTemplateAreas: { xs: '"attn" "board" "work"', md: '"board attn" "board work"' },
        gridTemplateRows: { md: "auto 1fr" },
      }}
    >
      <Box
        component="section"
        aria-labelledby="board-season"
        sx={{ ...boardCardSx, gridArea: "board", opacity: status === "loading" ? 0.6 : 1, transition: "opacity 120ms" }}
      >
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 1, flexWrap: "wrap", mb: 1 }}>
          <Typography id="board-season" variant="h2" component="h2">
            {boardTitle}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Open a field to log work or change its dates
          </Typography>
        </Box>
        <SeasonGantt rows={rows} today={today} label={boardLabel} />
        {totalPages > 1 && (
          <Box sx={{ display: "flex", justifyContent: "center", mt: 2 }}>
            <Pagination count={totalPages} page={Math.min(page, totalPages)} onChange={(e, value) => onPageChange(value)} color="primary" />
          </Box>
        )}
      </Box>
      <Box sx={{ gridArea: "attn", minWidth: 0 }}>
        <AttentionCard count={board.attentionCount} items={board.attention} showProject={showProject} />
      </Box>
      <Box sx={{ gridArea: "work", minWidth: 0 }}>
        <RecentWorkCard logs={logs} title={workTitle} showProject={showProject} today={today} />
      </Box>
    </Box>
  );
}
