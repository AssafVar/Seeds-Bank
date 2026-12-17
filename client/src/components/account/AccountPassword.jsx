import React, { useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import TextField from "@mui/material/TextField";
import useAuth from "../../hooks/useAuth";
import { changePassword, extractErrorMessage } from "../../services/serverCalls";
import { InlineSpinner } from "../common/Spinner.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

export const MIN_NEW_PASSWORD = 8;
export const MAX_NEW_PASSWORD = 72;

const empty = { current: "", next: "", confirm: "" };

function validate({ current, next, confirm }) {
  const errors = {};
  if (!current) errors.current = "Enter your current password.";
  if (next.length < MIN_NEW_PASSWORD) errors.next = `Use at least ${MIN_NEW_PASSWORD} characters.`;
  else if (next.length > MAX_NEW_PASSWORD) errors.next = `Use at most ${MAX_NEW_PASSWORD} characters.`;
  else if (current && next === current) errors.next = "Choose a password you are not using now.";
  if (confirm !== next) errors.confirm = "The passwords don't match.";
  return errors;
}

function AccountPassword() {
  const { updateActiveUser } = useAuth();
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [done, setDone] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const set = (key) => (e) => setValues((prev) => ({ ...prev, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    setDone(false);
    setServerError("");
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setIsSaving(true);
    try {
      const session = await changePassword(values.current, values.next);
      // The server rotated the session; keep this one signed in with the fresh token.
      if (session && typeof session.token === "string" && session.token) updateActiveUser(session);
      setValues(empty);
      setDone(true);
    } catch (err) {
      setServerError(extractErrorMessage(err, "Couldn't change your password. Try again."));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Box component="form" onSubmit={handleSubmit} noValidate sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <TextField
        label="Current password"
        type="password"
        value={values.current}
        onChange={set("current")}
        autoComplete="current-password"
        error={Boolean(errors.current)}
        helperText={errors.current}
        fullWidth
      />
      <TextField
        label="New password"
        type="password"
        value={values.next}
        onChange={set("next")}
        autoComplete="new-password"
        error={Boolean(errors.next)}
        helperText={errors.next || `At least ${MIN_NEW_PASSWORD} characters.`}
        fullWidth
      />
      <TextField
        label="Confirm new password"
        type="password"
        value={values.confirm}
        onChange={set("confirm")}
        autoComplete="new-password"
        error={Boolean(errors.confirm)}
        helperText={errors.confirm}
        fullWidth
      />
      <Box>
        <NeedsSignalButton type="submit" variant="contained" disabled={isSaving} sx={{ minHeight: 44 }}>
          {isSaving ? <InlineSpinner size={20} /> : "Change password"}
        </NeedsSignalButton>
      </Box>
      {serverError && <Alert severity="error">{serverError}</Alert>}
      {done && <Alert severity="success">Password changed.</Alert>}
    </Box>
  );
}

export default AccountPassword;
