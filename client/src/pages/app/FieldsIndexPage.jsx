import React, { useCallback, useState } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import MapOutlinedIcon from "@mui/icons-material/MapOutlined";
import FieldBoardView from "../../components/fields/board/FieldBoardView.jsx";
import useAuth from "../../hooks/useAuth";
import useFieldBoard from "../../hooks/useFieldBoard";
import { allFieldsBoardRows } from "../../libs/fieldBoard.js";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const summary = (board) => {
  const parts = [`${plural(board.totalCount, "field")} across ${plural(board.projectCount, "project")}`];
  if (board.attentionCount) parts.push(`${board.attentionCount} need${board.attentionCount === 1 ? "s" : ""} a look`);
  return parts.join(" · ");
};

function NoFields() {
  return (
    <Box sx={{ textAlign: "center", py: 5, px: 2, border: 1, borderStyle: "dashed", borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}>
      <MapOutlinedIcon aria-hidden="true" color="primary" sx={{ fontSize: 40 }} />
      <Typography variant="h2" component="h2" sx={{ mt: 1 }}>
        No fields yet
      </Typography>
      <Typography color="text.secondary" sx={{ maxWidth: 420, mx: "auto", mt: 0.75, mb: 2 }}>
        Fields belong to a project. Open a project and add a field on its Fields tab.
      </Typography>
      <Button component={RouterLink} to="/app/projects" variant="contained" sx={{ minHeight: 44 }}>
        Go to projects
      </Button>
    </Box>
  );
}

// Every field of every project: a season board grouped by project, what needs
// a look, and the latest work.
function FieldsIndexPage() {
  const { activeUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const page = Math.max(1, Number(searchParams.get("page")) || 1);
  const [today] = useState(() => new Date());
  const state = useFieldBoard({ userId: activeUser?.userId, page, pageSize: 20, logLimit: 8 });
  const board = state.board;

  const goToPage = useCallback(
    (target) =>
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set("page", String(target));
        return next;
      }),
    [setSearchParams]
  );

  return (
    <Box>
      <Box sx={{ mb: 2 }}>
        <Typography variant="h3" component="h1">
          Fields
        </Typography>
        {board && board.totalCount > 0 && (
          <Typography color="text.secondary" sx={{ mt: 0.25 }}>
            {summary(board)}
          </Typography>
        )}
      </Box>
      <FieldBoardView
        state={state}
        rows={board ? allFieldsBoardRows(board.items) : []}
        boardTitle="Season board"
        boardLabel="Season board, all projects"
        workTitle="Latest work, all fields"
        showProject
        page={page}
        onPageChange={goToPage}
        empty={<NoFields />}
        today={today}
      />
    </Box>
  );
}

export default FieldsIndexPage;
