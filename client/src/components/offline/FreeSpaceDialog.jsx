import React, { useRef, useState } from "react";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemText from "@mui/material/ListItemText";
import Typography from "@mui/material/Typography";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import { displayName } from "../../libs/offlineBundles";
import RemoveBundleDialog from "./RemoveBundleDialog";
import { focusRing } from "../../styles/offlineStyle";

const TIPS = ["Delete photos and videos you no longer need.", "Remove apps you do not use.", "Then come back here and tap Try again."];

// Three plain lines, no browser-specific steps (those change). Escape closes it.
// When this phone holds prepared populations, they are listed with a Remove button
// each: the only things this dialog can remove. Values and photos waiting to send are
// never listed and never removed here.
export default function FreeSpaceDialog({ open, onClose }) {
  const bundles = useOfflineBundles();
  const [confirm, setConfirm] = useState(null);
  const headingRef = useRef(null);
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
        {bundles.list.length > 0 && (
          <>
            <Typography ref={headingRef} component="h3" tabIndex={-1} sx={{ fontWeight: 700, mt: 1, outline: "none" }}>Populations saved on this phone</Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Removing one frees space. Values and photos waiting to send are not touched.
            </Typography>
            <List aria-label="Populations saved on this phone" sx={{ py: 0 }}>
              {bundles.list.map((b) => (
                <ListItem key={`${b.projectId}:${b.populationId}`} disableGutters sx={{ gap: 1, minHeight: 56 }}>
                  <ListItemText primary={displayName(b)} primaryTypographyProps={{ noWrap: true, title: displayName(b) }} />
                  <Button onClick={() => setConfirm(b)} aria-label={`Remove ${displayName(b)} from this phone`} sx={{ minHeight: 44, minWidth: 44, flexShrink: 0, ...focusRing }}>
                    Remove
                  </Button>
                </ListItem>
              ))}
            </List>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} autoFocus sx={{ minHeight: 44 }}>
          Close
        </Button>
      </DialogActions>
      {confirm && (
        <RemoveBundleDialog
          name={displayName(confirm)}
          onKeep={() => setConfirm(null)}
          onRemove={async () => {
            const target = confirm;
            setConfirm(null);
            await bundles.remove(target.projectId, target.populationId);
            headingRef.current?.focus();
          }}
        />
      )}
    </Dialog>
  );
}
