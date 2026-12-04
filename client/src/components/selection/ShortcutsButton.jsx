import React, { useState } from "react";
import IconButton from "@mui/material/IconButton";
import Popover from "@mui/material/Popover";
import Typography from "@mui/material/Typography";
import KeyboardOutlinedIcon from "@mui/icons-material/KeyboardOutlined";

export default function ShortcutsButton() {
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <IconButton aria-label="Keyboard shortcuts" aria-haspopup="dialog" aria-expanded={Boolean(anchor)} onClick={(e) => setAnchor(e.currentTarget)} sx={{ width: 44, height: 44 }}>
        <KeyboardOutlinedIcon />
      </IconButton>
      <Popover open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)} anchorOrigin={{ vertical: "bottom", horizontal: "right" }} transformOrigin={{ vertical: "top", horizontal: "right" }}>
        <div role="dialog" aria-label="Keyboard shortcuts" style={{ padding: 16, maxWidth: 320 }}>
          <Typography variant="subtitle2" component="h2" sx={{ mb: 0.5 }}>Keyboard shortcuts</Typography>
          <Typography variant="body2">K Keep · M Maybe · D Discard · C Clear decision (while a row has focus)</Typography>
        </div>
      </Popover>
    </>
  );
}
