import { useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import ConfirmDialog from "./ConfirmDialog.jsx";
import { InlineSpinner } from "../common/Spinner.jsx";

const touch = { minHeight: 44 };

// Create/edit panel for the Admin sections: a right-hand drawer from the
// sm breakpoint up, a bottom sheet on phones. The caller supplies the form
// fields as children plus the save/cancel wiring; an optional onDelete adds a
// Delete button that goes through a confirmation first.
function EditPanel({ open, onClose, title, message, onSave, saveLabel, saving, saveDisabled, onDelete, deleteNoun = "item", children }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <Drawer
        anchor={isPhone ? "bottom" : "right"}
        open={open}
        onClose={onClose}
        PaperProps={{
          role: "dialog",
          "aria-label": title,
          sx: isPhone
            ? { maxHeight: "90vh", borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundImage: "none" }
            : { width: 440, maxWidth: "100vw", backgroundImage: "none" },
        }}
      >
        {isPhone && (
          <Box aria-hidden sx={{ width: 40, height: 4, borderRadius: 1, bgcolor: "divider", mx: "auto", mt: 1, flexShrink: 0 }} />
        )}
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 2.5, pr: 1, pt: 1.5, pb: 1, flexShrink: 0 }}>
          <Typography component="h2" variant="h6" sx={{ flex: 1, minWidth: 0, fontSize: 17, fontWeight: 650 }}>
            {title}
          </Typography>
          <IconButton aria-label="Close" onClick={onClose} sx={{ width: 44, height: 44 }}>
            <CloseIcon />
          </IconButton>
        </Box>
        <Box sx={{ flex: 1, overflowY: "auto", px: { xs: 2, sm: 2.5 }, pt: 1, pb: 1 }}>
          <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>{children}</Box>
        </Box>
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            gap: 1.25,
            px: { xs: 2, sm: 2.5 },
            pt: 1.5,
            pb: "max(16px, env(safe-area-inset-bottom))",
            borderTop: 1,
            borderColor: "divider",
            flexShrink: 0,
            flexWrap: "wrap",
          }}
        >
          {onDelete && (
            <Button color="error" startIcon={<DeleteOutlineIcon />} onClick={() => setConfirmOpen(true)} sx={{ ...touch, mr: "auto" }}>
              Delete
            </Button>
          )}
          {message && (
            // Only failures reach the panel now; successes close it and show a toast.
            <Typography variant="body2" color="error" role="alert" sx={{ mr: "auto" }}>
              {message}
            </Typography>
          )}
          <Button onClick={onClose} sx={{ ...touch, flex: { xs: 1, sm: "none" } }}>
            Cancel
          </Button>
          <Button variant="contained" onClick={onSave} disabled={saveDisabled} sx={{ ...touch, flex: { xs: 1, sm: "none" } }}>
            {saving ? <InlineSpinner size={20} /> : saveLabel}
          </Button>
        </Box>
      </Drawer>
      {onDelete && (
        <ConfirmDialog
          open={confirmOpen}
          title={`Delete this ${deleteNoun}?`}
          message="This can't be undone."
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => {
            setConfirmOpen(false);
            onDelete();
          }}
        />
      )}
    </>
  );
}

export default EditPanel;
