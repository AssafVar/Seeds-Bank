import React, { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import Chip from "@mui/material/Chip";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import Link from "@mui/material/Link";
import TextField from "@mui/material/TextField";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import Typography from "@mui/material/Typography";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { deleteField, renameField } from "../../services/serverCalls";
import { STATUS_CHIP_COLOR, statusLabel } from "../../libs/fieldStatus.js";
import { formatArea, isContainerField, pluralSubFields } from "../../libs/fieldFormat.js";
import { rollupStatus } from "../../libs/season.js";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

export const NAME_MAX = 100;

function RenameDialog({ open, field, onClose, onSave }) {
  const [name, setName] = useState(field.name);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Enter a name.");
      return;
    }
    if (trimmed === field.name) {
      onClose();
      return;
    }
    setSaving(true);
    setError("");
    const updated = await renameField(field.userId, field.projectId, field.id, trimmed);
    setSaving(false);
    if (!updated) {
      setError("Could not rename the field. Try again.");
      return;
    }
    onSave(updated);
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <form onSubmit={submit} noValidate>
        <DialogTitle>Rename field</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label="Field name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            inputProps={{ maxLength: NAME_MAX }}
            error={Boolean(error)}
            helperText={error || " "}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} sx={{ minHeight: 44 }}>
            Cancel
          </Button>
          <NeedsSignalButton type="submit" variant="contained" disabled={saving} sx={{ minHeight: 44 }}>
            Save
          </NeedsSignalButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ open, field, subFieldCount, onClose, onDeleted }) {
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);

  const confirm = async () => {
    setDeleting(true);
    setError("");
    const ok = await deleteField(field.userId, field.projectId, field.id);
    setDeleting(false);
    if (ok) onDeleted();
    else setError("Could not delete the field. Try again.");
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Delete this field?</DialogTitle>
      <DialogContent>
        <DialogContentText>
          This removes {field.name}
          {subFieldCount > 0 ? `, its ${pluralSubFields(subFieldCount)}` : ""} and all work logged on {subFieldCount > 0 ? "them" : "it"}. It cannot be undone.
        </DialogContentText>
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} sx={{ minHeight: 44 }}>
          Cancel
        </Button>
        <NeedsSignalButton color="error" variant="contained" onClick={confirm} disabled={deleting} sx={{ minHeight: 44 }}>
          Delete field
        </NeedsSignalButton>
      </DialogActions>
    </Dialog>
  );
}

// The notebook header of a field: back link to the project's fields, the name
// as the page h1, the status (a container shows the roll-up of its sub-fields),
// area and sub-field count, then Rename and Delete.
export default function FieldHeader({ userId, projectId, projectName, field, subFields, onRenamed, onDeleted }) {
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const container = isContainerField(field);
  const status = container ? rollupStatus(subFields) : field.status || "planning";
  const meta = [projectName, formatArea(field.area), container ? pluralSubFields(subFields.length) : ""].filter(Boolean).join(" · ");
  // The dialogs need the ids; keep them off the shared field object.
  const target = { ...field, userId, projectId };

  return (
    <Box sx={{ mb: 1 }}>
      <Link
        component={RouterLink}
        to={`/app/projects/${encodeURIComponent(projectId)}/fields`}
        underline="hover"
        color="text.secondary"
        sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, minHeight: 44 }}
      >
        <ArrowBackIcon fontSize="small" aria-hidden="true" />
        Fields
      </Link>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
        <Typography variant="h4" component="h1" sx={{ wordBreak: "break-word", minWidth: 0 }}>
          {field.name}
        </Typography>
        <Chip
          label={container && subFields.length === 0 ? "Container" : statusLabel(status)}
          size="small"
          color={STATUS_CHIP_COLOR[status] || "default"}
          variant={status !== "planning" ? "filled" : "outlined"}
        />
        <Box sx={{ flex: 1 }} />
        {compact ? (
          <>
            <IconButton onClick={() => setRenaming(true)} aria-label={`Rename ${field.name}`} sx={{ width: 44, height: 44 }}>
              <EditOutlinedIcon />
            </IconButton>
            <IconButton color="error" onClick={() => setDeleting(true)} aria-label={`Delete ${field.name}`} sx={{ width: 44, height: 44 }}>
              <DeleteOutlineIcon />
            </IconButton>
          </>
        ) : (
          <>
            <Button startIcon={<EditOutlinedIcon />} onClick={() => setRenaming(true)} sx={{ minHeight: 44 }} aria-label={`Rename ${field.name}`}>
              Rename
            </Button>
            <Button color="error" startIcon={<DeleteOutlineIcon />} onClick={() => setDeleting(true)} sx={{ minHeight: 44 }} aria-label={`Delete ${field.name}`}>
              Delete
            </Button>
          </>
        )}
      </Box>
      <Typography color="text.secondary" sx={{ mt: 0.25, wordBreak: "break-word" }}>
        {meta}
      </Typography>
      {renaming && (
        <RenameDialog
          open
          field={target}
          onClose={() => setRenaming(false)}
          onSave={(updated) => {
            setRenaming(false);
            onRenamed(updated);
          }}
        />
      )}
      {deleting && <DeleteDialog open field={target} subFieldCount={subFields.length} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </Box>
  );
}
