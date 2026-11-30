import React from "react";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import LogoutIcon from "@mui/icons-material/Logout";
import useAuth from "../../hooks/useAuth";
import useSignOut from "../../shell/useSignOut";

function AccountSession() {
  const { activeUser } = useAuth();
  const signOut = useSignOut();

  return (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, overflowWrap: "anywhere" }}>
        Signed in as {activeUser?.email}.
      </Typography>
      <Button variant="outlined" startIcon={<LogoutIcon />} onClick={signOut} sx={{ minHeight: 44 }}>
        Sign out
      </Button>
    </>
  );
}

export default AccountSession;
