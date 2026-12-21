import React from "react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import { focusRing } from "../../styles/offlineStyle";

// "Remove {name} from this phone?" Focus starts on Keep. It only touches the
// prepared copy: values and photos waiting to send stay and still go out.
export default function RemoveBundleDialog({ name, onKeep, onRemove }) {
  return (
    <Dialog open onClose={onKeep} PaperProps={{ role: "alertdialog" }} aria-labelledby="remove-bundle-title" aria-describedby="remove-bundle-body" fullWidth maxWidth="xs">
      <DialogTitle id="remove-bundle-title">{`Remove ${name} from this phone?`}</DialogTitle>
      <DialogContent>
        <DialogContentText id="remove-bundle-body">
          It will no longer work without signal. Values and photos waiting to send stay on this phone and will still be sent. You can make it available offline again when you have signal.
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button onClick={onKeep} autoFocus sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>
          Keep
        </Button>
        <Button onClick={onRemove} variant="contained" color="error" sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>
          Remove
        </Button>
      </DialogActions>
    </Dialog>
  );
}
