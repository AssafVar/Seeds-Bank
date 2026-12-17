import React from "react";
import Box from "@mui/material/Box";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import CloseIcon from "@mui/icons-material/Close";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import StatusSlot from "../offline/StatusSlot";

export const SHEET_WIDTH = 400;

// A modal side sheet: right-anchored on desktop, a bottom sheet with a grab
// handle on phones. Esc and the backdrop call onClose; focus is trapped by MUI.
// `header` sits beside the title (e.g. a generation chip); `actions` is the
// footer that stays put while the body scrolls.
export default function PlantSheet({ open, title, titleId, header, actions, onClose, children }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  return (
    <Drawer
      open={open}
      onClose={onClose}
      anchor={phone ? "bottom" : "right"}
      PaperProps={{
        role: "dialog",
        "aria-modal": true,
        "aria-labelledby": titleId,
        "data-anchor": phone ? "bottom" : "right",
        sx: phone
          ? { maxHeight: "85vh", borderTopLeftRadius: 16, borderTopRightRadius: 16, display: "flex", flexDirection: "column" }
          : { width: SHEET_WIDTH, maxWidth: "100vw", display: "flex", flexDirection: "column" },
      }}
    >
      {phone && <Box aria-hidden="true" sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "divider", mx: "auto", mt: 1 }} />}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, px: 2, pt: phone ? 1 : 2, pb: 1, borderBottom: 1, borderColor: "divider" }}>
        <Typography id={titleId} variant="h6" component="h2" noWrap title={title} sx={{ fontFamily: "monospace", fontWeight: 700, minWidth: 0 }}>
          {title}
        </Typography>
        {header}
        <Box sx={{ ml: "auto", display: "flex", alignItems: "center", gap: 1, flexShrink: 0 }}>
          <StatusSlot />
          <IconButton onClick={onClose} aria-label="Close" sx={{ width: 44, height: 44 }}>
            <CloseIcon />
          </IconButton>
        </Box>
      </Box>
      <Box sx={{ flex: "1 1 auto", overflowY: "auto", px: 2, py: 2, display: "flex", flexDirection: "column", gap: 2 }}>{children}</Box>
      {actions && (
        <Box sx={{ display: "flex", gap: 1, justifyContent: "space-between", px: 2, py: 1.5, borderTop: 1, borderColor: "divider" }}>{actions}</Box>
      )}
    </Drawer>
  );
}
