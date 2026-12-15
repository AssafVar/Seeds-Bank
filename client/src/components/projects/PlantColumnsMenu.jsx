import React, { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Button from "@mui/material/Button";
import Checkbox from "@mui/material/Checkbox";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import ViewColumnOutlinedIcon from "@mui/icons-material/ViewColumnOutlined";
import { PHOTO_COLUMN_ID } from "../../libs/plantColumns";

// Shows or hides the trait columns. `traits` are the project's active traits and
// `hiddenIds` the ones the user turned off; onChange gets the new hidden ids.
// Tag, mother, father and actions always show. The menu stays open while
// toggling so several columns can be changed at once.
export default function PlantColumnsMenu({ traits, hiddenIds, projectId, onChange }) {
  const [anchor, setAnchor] = useState(null);
  // The Photos column counts with the traits: 2 traits and Photos is "of 3".
  const shown = traits.filter((t) => !hiddenIds.includes(t.id)).length + (hiddenIds.includes(PHOTO_COLUMN_ID) ? 0 : 1);
  const toggle = (id) => onChange(hiddenIds.includes(id) ? hiddenIds.filter((h) => h !== id) : [...hiddenIds, id]);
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
        {`Columns ${shown} of ${traits.length + 1}`}
      </Button>
      <Menu id="plant-columns-menu" anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)} MenuListProps={{ "aria-label": "Trait columns" }}>
        {traits.length === 0 && (
          <MenuItem component={RouterLink} to={`/app/projects/${encodeURIComponent(projectId)}/traits`} sx={{ minHeight: 44, "@media (pointer: coarse)": { minHeight: 44 } }}>
            No traits yet. Add one in the Traits tab.
          </MenuItem>
        )}
        <MenuItem role="menuitemcheckbox" aria-checked={!hiddenIds.includes(PHOTO_COLUMN_ID)} onClick={() => toggle(PHOTO_COLUMN_ID)} sx={{ minHeight: 44, "@media (pointer: coarse)": { minHeight: 44 } }}>
          <ListItemIcon>
            <Checkbox edge="start" checked={!hiddenIds.includes(PHOTO_COLUMN_ID)} tabIndex={-1} disableRipple inputProps={{ "aria-hidden": true }} sx={{ p: 0 }} />
          </ListItemIcon>
          <ListItemText>Photos</ListItemText>
        </MenuItem>
        {traits.map((t) => {
          const on = !hiddenIds.includes(t.id);
          return (
            <MenuItem key={t.id} role="menuitemcheckbox" aria-checked={on} onClick={() => toggle(t.id)} sx={{ minHeight: 44, "@media (pointer: coarse)": { minHeight: 44 } }}>
              <ListItemIcon>
                <Checkbox edge="start" checked={on} tabIndex={-1} disableRipple inputProps={{ "aria-hidden": true }} sx={{ p: 0 }} />
              </ListItemIcon>
              <ListItemText>{t.name}</ListItemText>
            </MenuItem>
          );
        })}
      </Menu>
    </>
  );
}
