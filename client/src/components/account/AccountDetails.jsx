import React, { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import InputAdornment from "@mui/material/InputAdornment";
import TextField from "@mui/material/TextField";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import useAuth from "../../hooks/useAuth";
import { extractErrorMessage, updateProfile } from "../../services/serverCalls";
import { InlineSpinner } from "../common/Spinner.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

const MAX_NAME = 80;

// Name (editable) and email (read-only: it is the sign-in).
function AccountDetails() {
  const { activeUser, updateActiveUser } = useAuth();
  const saved = activeUser?.userName || "";
  const [userName, setUserName] = useState(saved);
  const [status, setStatus] = useState(null); // { severity, text }
  const [isSaving, setIsSaving] = useState(false);

  const unchanged = userName.trim() === saved;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (unchanged || isSaving) return;
    setIsSaving(true);
    setStatus(null);
    try {
      const result = await updateProfile(userName.trim());
      updateActiveUser({ userName: result?.userName ?? userName.trim() });
      setUserName(result?.userName ?? userName.trim());
      setStatus({ severity: "success", text: "Saved" });
    } catch (err) {
      setStatus({ severity: "error", text: extractErrorMessage(err, "Couldn't save your name. Try again.") });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Box component="form" onSubmit={handleSubmit} noValidate sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <TextField
        label="Name"
        value={userName}
        onChange={(e) => setUserName(e.target.value)}
        autoComplete="name"
        inputProps={{ maxLength: MAX_NAME }}
        fullWidth
      />
      <TextField
        label="Email"
        value={activeUser?.email || ""}
        fullWidth
        InputProps={{
          readOnly: true,
          endAdornment: (
            <InputAdornment position="end">
              <LockOutlinedIcon fontSize="small" aria-hidden />
            </InputAdornment>
          ),
        }}
        helperText="Your email is your sign-in, so it can't be changed here."
      />
      <Box>
        <NeedsSignalButton type="submit" variant="contained" disabled={unchanged || isSaving} sx={{ minHeight: 44 }}>
          {isSaving ? <InlineSpinner size={20} /> : "Save name"}
        </NeedsSignalButton>
      </Box>
      {status && <Alert severity={status.severity}>{status.text}</Alert>}
    </Box>
  );
}

export default AccountDetails;
