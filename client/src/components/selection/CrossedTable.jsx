import React from "react";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Chip from "@mui/material/Chip";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import { decisionDate, ROWS_PER_PAGE } from "../../libs/selection";
import { srOnlySx } from "../../styles/selectionStyle";
import { CrossNotes } from "./CrossPlantCard.jsx";
import CrossChip from "./CrossChip.jsx";
import SelfChip from "./SelfChip.jsx";

// Desktop list of the kept plants (the mothers) for Mark crossed.
export default function CrossedTable({ items, projectId, ticked, fatherPlantId, repeatIds, onToggle, onToggleMany, page, rowsPerPage, total, onPage, onRowsPerPage, busy }) {
  const free = items.filter((i) => i.plantId !== fatherPlantId);
  const freeTicked = free.filter((i) => ticked.has(i.plantId)).length;
  const allFree = free.length > 0 && freeTicked === free.length;
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", opacity: busy ? 0.6 : 1 }}>
      <TableContainer>
        <Table size="medium" aria-busy={busy}>
          <caption style={srOnlySx}>Kept plants</caption>
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox" sx={{ width: 56 }}>
                <Checkbox
                  checked={allFree}
                  indeterminate={freeTicked > 0 && !allFree}
                  disabled={free.length === 0}
                  onChange={() => onToggleMany(free, !allFree)}
                  inputProps={{ "aria-label": "Tick all plants on this page" }}
                  sx={{ width: 44, height: 44 }}
                />
              </TableCell>
              <TableCell scope="col" component="th">Plant</TableCell>
              <TableCell scope="col" component="th">Selfing</TableCell>
              <TableCell scope="col" component="th">Crossing</TableCell>
              <TableCell scope="col" component="th">Decided</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((item) => {
              const on = ticked.has(item.plantId);
              const isFather = item.plantId === fatherPlantId;
              return (
                <TableRow
                  key={item.plantId}
                  hover={!isFather}
                  selected={on}
                  onClick={(e) => {
                    if (isFather || e.target.closest("a, input, button")) return;
                    onToggle(item);
                  }}
                  sx={{ height: 52, cursor: isFather ? "default" : "pointer" }}
                >
                  <TableCell padding="checkbox">
                    <Checkbox checked={on} disabled={isFather} onChange={() => onToggle(item)} inputProps={{ "aria-label": `Tick ${item.tag}` }} sx={{ width: 44, height: 44 }} />
                  </TableCell>
                  <TableCell scope="row" component="th" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
                    {item.tag}
                    {isFather && <Chip size="small" color="primary" label="This is the father" sx={{ ml: 1 }} />}
                  </TableCell>
                  <TableCell>{item.selfedCount > 0 ? <SelfChip item={item} projectId={projectId} /> : ""}</TableCell>
                  <TableCell>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                      <CrossChip item={item} projectId={projectId} />
                      <CrossNotes item={item} repeat={on && repeatIds.has(item.plantId)} />
                    </Box>
                  </TableCell>
                  <TableCell>{decisionDate(item.decidedAt)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <TablePagination
        component="div"
        count={total}
        page={page - 1}
        rowsPerPage={rowsPerPage}
        rowsPerPageOptions={ROWS_PER_PAGE}
        onPageChange={(e, p) => onPage(p + 1)}
        onRowsPerPageChange={(e) => onRowsPerPage(Number(e.target.value))}
      />
    </Paper>
  );
}
