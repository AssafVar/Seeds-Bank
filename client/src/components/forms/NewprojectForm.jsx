import React, { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import TextField from "@mui/material/TextField";
import useAuth from "../../hooks/useAuth.js";
import { createNewProject, extractErrorMessage } from "../../services/serverCalls.js";
import { InlineSpinner } from "../common/Spinner.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// The body of the New project dialog. Stays open with an inline error when the
// server refuses; calls onCreated and then onClose only after a successful save.
function NewprojectForm({ onClose, onCreated }) {
  const { activeUser } = useAuth();
  const [projectName, setProjectName] = useState("");
  const [plantType, setPlantType] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const canSubmit = projectName.trim() !== "" && plantType.trim() !== "";

  const submit = async (event) => {
    event.preventDefault();
    if (saving || !canSubmit) return;
    setSaving(true);
    setError("");
    try {
      await createNewProject(activeUser.userId, projectName.trim(), plantType.trim());
    } catch (err) {
      setError(extractErrorMessage(err, "Could not create the project. Nothing was changed."));
      setSaving(false);
      return;
    }
    onCreated?.();
    onClose();
  };

  return (
    <Box component="form" onSubmit={submit} noValidate sx={{ display: "contents" }}>
      <DialogContent>
        {error && (
          <Alert severity="error" role="alert" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}
        <Box sx={{ display: "grid", gap: 2, pt: 1 }}>
          <TextField
            id="projectName"
            label="Project name"
            required
            autoFocus
            fullWidth
            autoComplete="off"
            value={projectName}
            disabled={saving}
            onChange={(e) => setProjectName(e.target.value)}
          />
          <TextField
            id="plantType"
            label="Plant type"
            required
            fullWidth
            autoComplete="off"
            placeholder="Tomato"
            value={plantType}
            disabled={saving}
            onChange={(e) => setPlantType(e.target.value)}
          />
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button onClick={onClose} disabled={saving} sx={{ minHeight: 44 }}>
          Cancel
        </Button>
        <NeedsSignalButton type="submit" variant="contained" disabled={saving || !canSubmit} sx={{ minHeight: 44 }}>
          {saving ? <InlineSpinner size={20} /> : "Create project"}
        </NeedsSignalButton>
      </DialogActions>
    </Box>
  );
}

export default NewprojectForm;
