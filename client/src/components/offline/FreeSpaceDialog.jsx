import React from "react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";

const TIPS = ["Delete photos and videos you no longer need.", "Remove apps you do not use.", "Then come back here and tap Try again."];

// Three plain lines, no browser-specific steps (those change). Escape closes it.
export default function FreeSpaceDialog({ open, onClose }) {
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby="free-space-title" fullWidth maxWidth="xs">
      <DialogTitle id="free-space-title">Free up space</DialogTitle>
      <DialogContent>
        <List sx={{ listStyleType: "disc", pl: 2.5, py: 0 }}>
          {TIPS.map((tip) => (
            <ListItem key={tip} sx={{ display: "list-item", px: 0, py: 0.5 }}>
              <ListItemText primary={tip} />
            </ListItem>
          ))}
        </List>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} autoFocus sx={{ minHeight: 44 }}>
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
