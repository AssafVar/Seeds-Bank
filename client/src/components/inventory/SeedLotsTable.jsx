import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import GrassOutlinedIcon from "@mui/icons-material/GrassOutlined";
import { INVENTORY_ROWS, parentLabel, shortDate } from "../../libs/seeds";
import { srOnlySx } from "../../styles/selectionStyle";
import RowMenu from "./RowMenu.jsx";
import StatusChip from "./StatusChip.jsx";

const num = { textAlign: "right", fontVariantNumeric: "tabular-nums" };
// The app's sidebar takes ~270px of the viewport, so columns hide earlier than the
// viewport alone suggests: Becomes from lg, Storage only from xl.
const wide = { display: { xs: "none", lg: "table-cell" } };
const widest = { display: { xs: "none", xl: "table-cell" } };
// Tighter cells below lg so the row actions stay on screen at ~900px.
const tableSx = { minWidth: 0, "& .MuiTableCell-root": { px: { xs: 1, lg: 1.75 } } };
const n = (v) => (v === null || v === undefined ? "" : v.toLocaleString());

// Desktop list of seed lots.
export default function SeedLotsTable({ items, actions, page, rowsPerPage, total, onPage, onRowsPerPage, busy }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", opacity: busy ? 0.6 : 1 }}>
      <TableContainer>
        <Table stickyHeader aria-busy={busy} sx={tableSx}>
          <caption style={srOnlySx}>Seed lots</caption>
          <TableHead>
            <TableRow>
              <TableCell component="th" scope="col">Parent</TableCell>
              <TableCell component="th" scope="col">Pollinated</TableCell>
              <TableCell component="th" scope="col">Harvested</TableCell>
              <TableCell component="th" scope="col" sx={num}>Seeds</TableCell>
              <TableCell component="th" scope="col" sx={num}>Sown</TableCell>
              <TableCell component="th" scope="col" sx={num}>Left</TableCell>
              <TableCell component="th" scope="col" sx={wide}>Becomes</TableCell>
              <TableCell component="th" scope="col" sx={widest}>Storage</TableCell>
              <TableCell component="th" scope="col">Status</TableCell>
              <TableCell component="th" scope="col"><Box component="span" sx={srOnlySx}>Actions</Box></TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {items.map((row) => {
              const hasLot = row.lotId !== null && row.lotId !== undefined;
              const tag = parentLabel(row);
              return (
                <TableRow key={`${row.pollinationId}-${row.lotId ?? "none"}`} hover sx={{ height: 52, "&:focus-within": { bgcolor: "action.hover" } }}>
                  <TableCell component="th" scope="row" sx={{ fontWeight: 700, whiteSpace: "nowrap" }}>
                    {tag}
                    {row.isSelf && <Typography component="span" variant="caption" color="text.secondary">{" · selfed"}</Typography>}
                    {!row.isSelf && row.father && <Typography component="span" variant="caption" color="text.secondary">{" · cross"}</Typography>}
                  </TableCell>
                  <TableCell>{shortDate(row.pollinatedOn)}</TableCell>
                  <TableCell>{row.harvestedOn ? shortDate(row.harvestedOn) : ""}</TableCell>
                  <TableCell sx={num}>
                    {row.status === "countLater" ? (
                      <Button size="small" variant="outlined" color="secondary" onClick={(e) => actions.onEdit(row, e.currentTarget, true)} sx={{ minHeight: 36, borderStyle: "dashed", whiteSpace: "nowrap" }}>Enter count</Button>
                    ) : row.status === "notHarvested" ? (
                      <Button size="small" variant="outlined" onClick={(e) => actions.onAdd(row, e.currentTarget)} sx={{ minHeight: 36, borderStyle: "dashed", whiteSpace: "nowrap" }}>Add harvest</Button>
                    ) : (
                      n(row.seedCount)
                    )}
                  </TableCell>
                  <TableCell sx={num}>
                    {hasLot && row.seedCount !== null ? (
                      row.sownCount > 0 ? (
                        <Button size="small" aria-label={`Sowing history of ${tag}`} onClick={(e) => actions.onHistory(row, e.currentTarget)} sx={{ minHeight: 44, minWidth: 44, textDecoration: "underline", fontVariantNumeric: "tabular-nums" }}>{n(row.sownCount)}</Button>
                      ) : (
                        n(row.sownCount)
                      )
                    ) : (
                      ""
                    )}
                  </TableCell>
                  <TableCell sx={{ ...num, fontWeight: 700 }}>{n(row.remaining)}</TableCell>
                  <TableCell sx={wide}>{row.becomes ? row.becomes.label : "No line: a parent was removed"}</TableCell>
                  <TableCell sx={{ ...widest, maxWidth: 160 }}>
                    <Typography variant="body2" noWrap title={row.storage || undefined}>{hasLot ? row.storage || "No storage place" : ""}</Typography>
                  </TableCell>
                  <TableCell><StatusChip status={row.status} /></TableCell>
                  <TableCell>
                    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", whiteSpace: "nowrap" }}>
                      {row.status === "hasSeed" && row.remaining > 0 && row.becomes && (
                        <Button size="small" startIcon={<GrassOutlinedIcon />} aria-label={`Sow ${tag}`} onClick={(e) => actions.onSow(row, e.currentTarget)} sx={{ minHeight: 44, minWidth: 44 }}>Sow</Button>
                      )}
                      <IconButton aria-label={`${hasLot ? "Edit harvest" : "Add harvest"} of ${tag}`} onClick={(e) => (hasLot ? actions.onEdit(row, e.currentTarget) : actions.onAdd(row, e.currentTarget))} sx={{ width: 44, height: 44 }}>
                        <EditOutlinedIcon />
                      </IconButton>
                      <RowMenu row={row} tag={tag} actions={actions} />
                    </Box>
                  </TableCell>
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
        rowsPerPageOptions={INVENTORY_ROWS}
        onPageChange={(e, p) => onPage(p + 1)}
        onRowsPerPageChange={(e) => onRowsPerPage(Number(e.target.value))}
      />
    </Paper>
  );
}
