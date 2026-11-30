import { useState } from "react";
import IconButton from "@mui/material/IconButton";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TableHead from "@mui/material/TableHead";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { InlineSpinner } from "../common/Spinner.jsx";

// Generic table for the Admin page's create/edit/delete sections (News,
// Vegetable varieties, Workers) - the caller supplies the columns and rows,
// only the table chrome, the edit/delete actions column, and the delete
// confirmation gate are shared.
// On a phone the table scrolls sideways; the actions column stays pinned to the right edge so Edit
// and Delete are always in reach.
const stickyActionsSx = {
  position: "sticky",
  right: 0,
  bgcolor: "background.paper",
  borderLeft: { xs: 1, sm: 0 },
  borderColor: "divider",
  whiteSpace: "nowrap",
  px: { xs: 0.5, sm: 2 },
};

// A column with hideBelow: "sm" is left out on screens narrower than that breakpoint.
const columnSx = (col) => ({
  ...(col.hideBelow ? { display: { xs: "none", [col.hideBelow]: "table-cell" } } : null),
  ...col.cellSx,
});

function CrudTable({ columns, rows, getRowId, getRowLabel, selectedId, onEdit, onRowClick, onDelete, deletingId, emptyText, deleteNoun = "row" }) {
  const [confirmId, setConfirmId] = useState(null);

  if (rows.length === 0) {
    return (
      <Typography variant="body2" sx={{ p: 2 }}>
        {emptyText}
      </Typography>
    );
  }

  const confirmRow = confirmId != null ? rows.find((row) => getRowId(row) === confirmId) : null;

  return (
    <>
      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              {columns.map((col) => (
                <TableCell key={col.key} align={col.align} sx={col.hideBelow ? columnSx({ hideBelow: col.hideBelow }) : undefined}>
                  {col.header}
                </TableCell>
              ))}
              <TableCell align="right" sx={{ ...stickyActionsSx, pr: { xs: 1.5, sm: 2 } }}>
                Actions
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => {
              const id = getRowId(row);
              return (
                <TableRow
                  key={id}
                  hover={Boolean(onRowClick)}
                  selected={selectedId === id}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  sx={onRowClick ? { cursor: "pointer" } : undefined}
                >
                  {columns.map((col) => (
                    <TableCell key={col.key} align={col.align} sx={columnSx(col)}>
                      {col.render ? col.render(row) : row[col.key]}
                    </TableCell>
                  ))}
                  <TableCell align="right" sx={stickyActionsSx}>
                    <IconButton
                      aria-label={`Edit ${getRowLabel ? getRowLabel(row) : "row"}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(row);
                      }}
                      sx={{ width: 44, height: 44 }}
                    >
                      <EditIcon fontSize="small" />
                    </IconButton>
                    <IconButton
                      aria-label={`Delete ${getRowLabel ? getRowLabel(row) : "row"}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setConfirmId(id);
                      }}
                      disabled={deletingId === id}
                      sx={{ width: 44, height: 44 }}
                    >
                      {deletingId === id ? (
                        <InlineSpinner size={16} />
                      ) : (
                        <DeleteIcon color="error" fontSize="small" />
                      )}
                    </IconButton>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      <ConfirmDialog
        open={confirmId != null}
        title={`Delete this ${deleteNoun}?`}
        message={
          confirmRow && getRowLabel
            ? `Delete "${getRowLabel(confirmRow)}"? This can't be undone.`
            : "This can't be undone."
        }
        onCancel={() => setConfirmId(null)}
        onConfirm={() => {
          onDelete(confirmId);
          setConfirmId(null);
        }}
      />
    </>
  );
}

export default CrudTable;
