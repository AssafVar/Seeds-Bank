import React, { useCallback, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import UndoOutlinedIcon from "@mui/icons-material/UndoOutlined";
import usePagedList from "../../hooks/usePagedList";
import { describeSeedError, parentLabel } from "../../libs/seeds";
import { getLotSowings, getSeedLot } from "../../services/serverCalls";
import SeedSheet from "../seeds/SeedSheet.jsx";
import UndoSowingDialog from "./UndoSowingDialog.jsx";

const dateText = (iso) => {
  const [y, m, d] = String(iso).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
};

// A lot's sowings, each with an Undo that asks first. `onUndone(sowing, result)` runs after one is undone.
export default function SowingHistorySheet({ row: initialRow, userId, projectId, onClose, onUndone }) {
  const [undoing, setUndoing] = useState(null);
  const [row, setRow] = useState(initialRow);
  const fetchPage = useCallback(
    async (page, size) => {
      const res = await getLotSowings(userId, projectId, row.lotId, { page, pageSize: size });
      return { items: res.items ?? [], total: res.totalCount ?? 0 };
    },
    [userId, projectId, row.lotId]
  );
  const list = usePagedList({ fetchPage, identity: `${userId}|${projectId}|${row.lotId}`, paramsKey: "", append: true });
  const remaining = Math.max(0, list.total - list.items.length);
  const forbidden = list.status === "error" && describeSeedError(list.error).kind === "forbidden";
  const total = (row.seedCount ?? 0).toLocaleString();

  let body;
  if (list.status === "loading") {
    body = (
      <Box role="status" aria-label="Loading sowing history" sx={{ display: "grid", gap: 1 }}>
        {[0, 1, 2].map((i) => <Skeleton key={i} variant="rounded" height={72} />)}
      </Box>
    );
  } else if (list.status === "error") {
    body = (
      <Alert severity="error" role="alert" action={forbidden ? null : <Button color="inherit" onClick={list.retry} sx={{ minHeight: 44 }}>Try again</Button>}>
        {forbidden ? "You do not have permission to see this project's seed." : "Could not load the sowing history. Check your connection and try again."}
      </Alert>
    );
  } else if (list.items.length === 0) {
    body = <Typography color="text.secondary">No seed from this lot was sown.</Typography>;
  } else {
    body = (
      <Box component="ul" aria-label="Sowings" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
        {list.items.map((s) => (
          <Paper component="li" key={s.sowingId} variant="outlined" sx={{ p: 1.5, borderRadius: 2, display: "grid", gap: 0.5 }}>
            <Typography sx={{ fontWeight: 700 }}>
              {`${dateText(s.sownOn)} · ${s.quantity.toLocaleString()} ${s.quantity === 1 ? "seed" : "seeds"} from this lot · ${s.total.toLocaleString()} in the sowing`}
            </Typography>
            {(s.groups ?? []).length > 0 ? (
              s.groups.map((g, i) => <Typography key={i} variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{`${g.lineName} · ${g.label} — ${g.populationName}`}</Typography>)
            ) : (
              (s.populations ?? []).length > 0 && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{s.populations.join(", ")}</Typography>
            )}
            <Box>
              <Button color="error" startIcon={<UndoOutlinedIcon />} onClick={() => setUndoing(s.sowingId)} aria-label={`Undo sowing of ${dateText(s.sownOn)}`} sx={{ minHeight: 44 }}>Undo sowing</Button>
            </Box>
          </Paper>
        ))}
        {remaining > 0 && (
          <Box component="li" sx={{ listStyle: "none" }}>
            <Button fullWidth variant="outlined" disabled={list.loadingMore} onClick={list.loadMore} sx={{ minHeight: 48 }}>Show more</Button>
            {list.moreError && <Alert severity="error" sx={{ mt: 1 }}>Could not load more. Check your connection and try again.</Alert>}
          </Box>
        )}
      </Box>
    );
  }

  return (
    <>
      <SeedSheet
        open
        titleId="history-sheet-title"
        title="Sowing history"
        subtitle={`${parentLabel(row)} · Sown ${(row.sownCount ?? 0).toLocaleString()} of ${total}`}
        onClose={onClose}
        actions={<Button onClick={onClose} sx={{ minHeight: 44 }}>Close</Button>}
      >
        {body}
      </SeedSheet>
      {undoing !== null && (
        <UndoSowingDialog
          userId={userId}
          projectId={projectId}
          sowingId={undoing}
          onClose={() => setUndoing(null)}
          onUndone={(sowing, result) => {
            setUndoing(null);
            list.reload();
            Promise.resolve(getSeedLot(userId, projectId, row.lotId)).then((fresh) => fresh?.lotId && setRow(fresh), () => {});
            onUndone(sowing, result);
          }}
        />
      )}
    </>
  );
}
