import React, { useState } from "react";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import ViewColumnOutlinedIcon from "@mui/icons-material/ViewColumnOutlined";
import { ALL_TRAIT_KEYS, TRAIT_COLUMN_DEFS } from "../../libs/plantColumns";

// Shows or hides the trait columns. Tag, mother, father and actions always show.
// The menu stays open while toggling so several columns can be changed at once.
export default function PlantColumnsMenu({ traitKeys, onChange }) {
  const [anchor, setAnchor] = useState(null);
  const toggle = (key) => {
    const next = traitKeys.includes(key) ? traitKeys.filter((k) => k !== key) : [...traitKeys, key];
    onChange(ALL_TRAIT_KEYS.filter((k) => next.includes(k)));
  };
  return (
    <>
      <Button
        startIcon={<ViewColumnOutlinedIcon />}
        aria-haspopup="true"
        aria-expanded={Boolean(anchor)}
        aria-controls={anchor ? "plant-columns-menu" : undefined}
        onClick={(e) => setAnchor(e.currentTarget)}
        sx={{ minHeight: 44 }}
      >
        {`Columns ${traitKeys.length} of ${ALL_TRAIT_KEYS.length}`}
      </Button>
      <Menu id="plant-columns-menu" anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} MenuListProps={{ "aria-label": "Trait columns" }}>
        {TRAIT_COLUMN_DEFS.map((c) => {
          const on = traitKeys.includes(c.key);
          return (
            <MenuItem key={c.key} role="menuitemcheckbox" aria-checked={on} onClick={() => toggle(c.key)} sx={{ minHeight: 44 }}>
              <ListItemIcon>
                <Checkbox edge="start" checked={on} tabIndex={-1} disableRipple inputProps={{ "aria-hidden": true }} sx={{ p: 0 }} />
              </ListItemIcon>
              <ListItemText>{c.label}</ListItemText>
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}
