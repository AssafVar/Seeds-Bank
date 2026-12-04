import React from "react";
import ListSubheader from "@mui/material/ListSubheader";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";

// "Pick a population": one item per population, grouped by line.
// `groups`: [{ lineId, lineName, items: [{ id, text }] }]. Items are at least 48 px tall.
export default function PopulationMenu({ anchorEl, onClose, groups, onPick }) {
  return (
    <Menu
      anchorEl={anchorEl}
      open={Boolean(anchorEl)}
      onClose={onClose}
      MenuListProps={{ "aria-label": "Pick a population" }}
      PaperProps={{ sx: { maxHeight: "60vh" } }}
    >
      {groups.flatMap((g) => [
        groups.length > 1 || g.lineName ? (
          <ListSubheader key={`line-${g.lineId}`} sx={{ lineHeight: "36px" }}>{g.lineName}</ListSubheader>
        ) : null,
        ...g.items.map((p) => (
          <MenuItem key={p.id} sx={{ minHeight: 48 }} onClick={() => onPick(p.id)}>
            {p.text}
          </MenuItem>
        )),
      ])}
    </Menu>
  );
}
