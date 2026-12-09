import React from "react";
import Box from "@mui/material/Box";
import Checkbox from "@mui/material/Checkbox";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { decisionDate, ROWS_PER_PAGE } from "../../libs/selection";
import { notSelfedIds } from "../../libs/seeds";
import { srOnlySx } from "../../styles/selectionStyle";
import SelfChip from "./SelfChip.jsx";

// Desktop list of the kept plants for Mark selfed.
export default function SelfedTable({ items, projectId, ticked, onToggle, onToggleMany, page, rowsPerPage, total, onPage, onRowsPerPage, busy }) {
  const free = notSelfedIds(items);
  const freeTicked = free.filter((id) => ticked.has(id)).length;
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
                  onChange={() => onToggleMany(items.filter((i) => free.includes(i.plantId)), !allFree)}
                  inputProps={{ "aria-label": "Tick all plants not yet selfed on this page" }}
                  sx={{ width: 44, height: 44 }}
                />
              </TableCell>
              <TableCell scope="col" component="th">Plant</TableCell>
              <TableCell scope="col" component="th">Selfing</TableCell>
              <TableCell scope="col" component="th">Decided</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((item) => {
              const on = ticked.has(item.plantId);
              return (
                <TableRow
                  key={item.plantId}
                  hover
                  selected={on}
                  onClick={(e) => {
                    if (e.target.closest("a, input, button")) return;
                    onToggle(item);
                  }}
                  sx={{ height: 52, cursor: "pointer" }}
                >
                  <TableCell padding="checkbox">
                    <Checkbox checked={on} onChange={() => onToggle(item)} inputProps={{ "aria-label": `Tick ${item.tag}` }} sx={{ width: 44, height: 44 }} />
                  </TableCell>
                  <TableCell scope="row" component="th" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>{item.tag}</TableCell>
                  <TableCell>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                      <SelfChip item={item} projectId={projectId} />
                      {on && item.selfedCount > 0 && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                          <InfoOutlinedIcon fontSize="inherit" aria-hidden="true" />
                          Will be recorded again.
                        </Typography>
                      )}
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
