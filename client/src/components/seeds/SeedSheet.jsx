import React from "react";
import Box from "@mui/material/Box";
import Dialog from "@mui/material/Dialog";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import CloseIcon from "@mui/icons-material/Close";

// Alert whose action buttons sit on their own row under the message.
export const stackedAction = { flexWrap: "wrap", "& .MuiAlert-message": { flex: "1 1 100%" }, "& .MuiAlert-action": { flex: "1 1 100%", ml: 0, pl: 0, pt: 0, "& .MuiButton-root": { whiteSpace: "nowrap" } } };

// The shell of the Mark selfed and Inventory forms: a bottom sheet on a phone, a
// centred dialog (`width`, 520px by default) on desktop. Focus is trapped, Esc and the backdrop close
// it unless `busy`. `onExited` runs once the close animation has finished and focus has been
// handed back (use it to move focus when the opener is gone). `actions` sit in a footer that stays in view.
export default function SeedSheet({ open, title, subtitle, titleId, busy, onClose, children, actions, onSubmit, onExited, width = 520 }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const close = () => {
    if (!busy) onClose();
  };
  const content = (
    <Box component="form" onSubmit={onSubmit} noValidate sx={{ display: "flex", flexDirection: "column", minHeight: 0, maxHeight: "inherit", flex: 1 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, px: 2, pt: 1, pb: 1, borderBottom: 1, borderColor: "divider" }}>
        <Box sx={{ flex: 1, minWidth: 0, pt: 0.75 }}>
          <Typography id={titleId} variant="h6" component="h2" sx={{ overflowWrap: "anywhere" }}>{title}</Typography>
          {subtitle && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>{subtitle}</Typography>}
        </Box>
        <IconButton aria-label="Close" onClick={close} disabled={busy} sx={{ width: 44, height: 44 }}>
          <CloseIcon />
        </IconButton>
      </Box>
      <Box sx={{ flex: 1, overflowY: "auto", p: 2, display: "grid", gap: 2, alignContent: "start", minHeight: 0 }}>{children}</Box>
      <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, flexWrap: "wrap", px: 2, py: 1.5, borderTop: 1, borderColor: "divider" }}>{actions}</Box>
    </Box>
  );
  if (isPhone) {
    return (
      <Drawer
        open={open}
        anchor="bottom"
        onClose={close}
        SlideProps={{ onExited }}
        PaperProps={{ role: "dialog", "aria-modal": "true", "aria-labelledby": titleId, sx: { maxHeight: "92%", display: "flex", flexDirection: "column", borderTopLeftRadius: 16, borderTopRightRadius: 16 } }}
      >
        {content}
      </Drawer>
    );
  }
  return (
    <Dialog open={open} onClose={close} TransitionProps={{ onExited }} fullWidth maxWidth={false} aria-labelledby={titleId} PaperProps={{ sx: { width, maxWidth: "calc(100% - 32px)", maxHeight: "calc(100% - 64px)", display: "flex", flexDirection: "column" } }}>
      {content}
    </Dialog>
  );
}
