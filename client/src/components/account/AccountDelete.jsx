import React, { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import TextField from "@mui/material/TextField";
import Typography from "@mui/material/Typography";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import useAuth from "../../hooks/useAuth";
import useSignOut from "../../shell/useSignOut";
import { deleteAccount, extractErrorMessage } from "../../services/serverCalls";
import { InlineSpinner } from "../common/Spinner.jsx";
import NeedsSignalButton from "../offline/NeedsSignalButton.jsx";

// The danger zone. The typed email is only a typo guard; the server checks the
// password. A 409 means the account can't be deleted yet and nothing is changed.
function AccountDelete() {
  const { activeUser } = useAuth();
  const signOut = useSignOut();
  const [open, setOpen] = useState(false);
  const [typedEmail, setTypedEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null); // { message, code }
  const [isDeleting, setIsDeleting] = useState(false);

  const email = activeUser?.email || "";
  const emailMatches = email !== "" && typedEmail.trim().toLowerCase() === email.toLowerCase();
  const canDelete = emailMatches && password !== "" && !isDeleting;

  const close = () => {
    if (isDeleting) return;
    setOpen(false);
    setTypedEmail("");
    setPassword("");
    setError(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canDelete) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteAccount(password);
    } catch (err) {
      setError({
        message: extractErrorMessage(err, "Couldn't delete your account. Try again."),
        code: err?.response?.status === 409 ? err.response.data?.code : undefined,
      });
      setIsDeleting(false);
      return;
    }
    // Deleted: clear the session (removes the stored user and token) and leave.
    signOut();
  };

  return (
    <>
      <Box sx={{ border: 1, borderColor: "error.main", borderRadius: 2, p: 2 }}>
        <Typography sx={{ mb: 1.5 }}>Deleting your account removes your sign-in. You can't undo it.</Typography>
        <Button
          color="error"
          variant="outlined"
          startIcon={<DeleteOutlineIcon />}
          onClick={() => setOpen(true)}
          sx={{ minHeight: 44 }}
        >
          Delete account…
        </Button>
      </Box>
      <Dialog open={open} onClose={close} fullWidth maxWidth="xs" aria-labelledby="delete-account-title">
        <Box component="form" onSubmit={handleSubmit} noValidate>
          <DialogTitle id="delete-account-title">Delete your account?</DialogTitle>
          <DialogContent sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <DialogContentText>
              This removes your sign-in and can't be undone. Type your email and enter your password to confirm.
            </DialogContentText>
            <TextField
              label="Type your email to confirm"
              value={typedEmail}
              onChange={(e) => setTypedEmail(e.target.value)}
              autoComplete="off"
              fullWidth
              sx={{ mt: 1 }}
            />
            <TextField
              label="Password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              fullWidth
            />
            {error && (
              <Alert severity="error">
                {error.message}
                {error.code === "owns-projects" && (
                  <>
                    {" "}
                    <Button component={RouterLink} to="/app/projects" size="small" color="inherit" sx={{ minHeight: 44, textDecoration: "underline" }}>
                      Go to Projects
                    </Button>
                  </>
                )}
              </Alert>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={close} disabled={isDeleting} sx={{ minHeight: 44 }}>
              Cancel
            </Button>
            <NeedsSignalButton type="submit" variant="contained" color="error" disabled={!canDelete} sx={{ minHeight: 44 }}>
              {isDeleting ? <InlineSpinner size={20} /> : "Delete account"}
            </NeedsSignalButton>
          </DialogActions>
        </Box>
      </Dialog>
    </>
  );
}

export default AccountDelete;
