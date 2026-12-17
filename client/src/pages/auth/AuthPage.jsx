import React from "react";
import { Link as RouterLink, useLocation } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import RegisterForm from "../../components/forms/RegisterForm";
import useAuth from "../../hooks/useAuth";
import useItemsWaitingForExpiredUser from "../../hooks/useItemsWaitingForExpiredUser";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { safeAppPath } from "../../routes/returnTo";
import { cardSx, pageTitleSx } from "../../styles/publicStyle";

const COPY = {
  signin: {
    title: "Sign in",
    lead: "Welcome back. Pick up where you left off.",
    docTitle: "Sign in · Seeds Bank",
  },
  signup: {
    title: "Create your account",
    lead: "It takes a minute. Then start your first project.",
    docTitle: "Create account · Seeds Bank",
  },
};

// The /signin and /signup pages. Both are wrapped in SignedOutOnly (see
// App.js), which sends a user who is signed in, or has just signed in, to the
// app. mode is "signin" or "signup".
function AuthPage({ mode }) {
  const isSignup = mode === "signup";
  const { title, lead, docTitle } = COPY[isSignup ? "signup" : "signin"];
  const location = useLocation();
  useDocumentTitle(docTitle);
  const { activeUser } = useAuth() ?? {};
  const itemsWaiting = useItemsWaitingForExpiredUser(isSignup ? null : activeUser);

  // A guard sent the visitor here from a page that needs an account.
  const wasSentHere = Boolean(safeAppPath(location.state?.from));

  return (
    <Box sx={{ py: { xs: 3, sm: 7 } }}>
      <Box sx={{ ...cardSx, maxWidth: 440, mx: "auto", p: { xs: 2.25, sm: 3.5 }, display: "grid", gap: 1.75 }}>
        <Box>
          <Typography variant="h1" sx={{ ...pageTitleSx, fontSize: "1.35rem", letterSpacing: "-0.01em" }}>
            {title}
          </Typography>
          <Typography color="text.secondary" sx={{ mt: 0.25 }}>
            {lead}
          </Typography>
        </Box>
        {itemsWaiting && (
          <Alert severity="info">Items are waiting on this phone for the account whose login ran out. Sign in with the same account to send them.</Alert>
        )}
        {wasSentHere && <Alert severity="info">Sign in to continue to that page.</Alert>}
        <RegisterForm isSignup={isSignup} />
      </Box>
      <Typography color="text.secondary" sx={{ textAlign: "center", mt: 1.5, fontSize: "0.88rem" }}>
        Prefer to look around first?{" "}
        <Link component={RouterLink} to="/about" sx={{ fontWeight: 600, display: "inline-flex", alignItems: "center", minHeight: 44 }}>
          See what it does
        </Link>
      </Typography>
    </Box>
  );
}

export default AuthPage;
