import React, { useRef, useState } from "react";
import Divider from "@mui/material/Divider";
import IconButton from "@mui/material/IconButton";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import MoreVertIcon from "@mui/icons-material/MoreVert";

// The overflow menu of a row. `actions`: { onAdd, onEdit, onAnother, onPollination, onDelete, onHistory }
// each called with (row, openerElement).
export default function RowMenu({ row, tag, actions }) {
  const [anchor, setAnchor] = useState(null);
  const opener = useRef(null);
  const hasLot = row.lotId !== null && row.lotId !== undefined;
  const run = (fn) => () => {
    setAnchor(null);
    fn(row, opener.current);
  };
  const sownBlocked = hasLot && !row.canDelete;
  return (
    <>
      <IconButton ref={opener} aria-label={`More actions for ${tag}`} aria-haspopup="menu" aria-expanded={Boolean(anchor)} onClick={(e) => setAnchor(e.currentTarget)} sx={{ width: 44, height: 44 }}>
        <MoreVertIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        {hasLot
          ? [
              <MenuItem key="edit" onClick={run(actions.onEdit)} sx={{ minHeight: 44 }}>Edit harvest</MenuItem>,
              <MenuItem key="another" onClick={run(actions.onAnother)} sx={{ minHeight: 44 }}>Add another harvest</MenuItem>,
              ...(row.sownCount > 0 ? [<MenuItem key="history" onClick={run(actions.onHistory)} sx={{ minHeight: 44 }}>Sowing history</MenuItem>] : []),
            ]
          : [<MenuItem key="add" onClick={run(actions.onAdd)} sx={{ minHeight: 44 }}>Add harvest</MenuItem>]}
        <MenuItem onClick={run(actions.onPollination)} sx={{ minHeight: 44 }}>Edit pollination date and note</MenuItem>
        <Divider />
        <MenuItem onClick={run(actions.onDelete)} disabled={sownBlocked} sx={{ minHeight: 44, color: "error.main" }}>
          <ListItemText
            primary={hasLot ? "Delete this lot" : "Delete this pollination"}
            secondary={sownBlocked ? "Seed from this lot was sown." : undefined}
            secondaryTypographyProps={{ sx: { whiteSpace: "normal" } }}
          />
        </MenuItem>
      </Menu>
    </>
  );
}
