import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import useAuth from "../../hooks/useAuth";
import useDocumentTitle from "../../hooks/useDocumentTitle";

// inApp is true for the 404 inside the app shell, so its links stay in the shell.
function NotFoundPage({ inApp = false }) {
  const { activeUser } = useAuth();
  useDocumentTitle("Page not found · Seeds Bank");

  const home = inApp || activeUser ? { to: "/app", label: "Back to the app" } : { to: "/", label: "Go to the home page" };
  const base = inApp ? "/app" : "";

  return (
    <Box sx={{ py: { xs: 5, sm: 10 }, maxWidth: 720, display: "grid", gap: 1.75, justifyItems: "start" }}>
      <Typography
        aria-hidden="true"
        sx={{ fontSize: { xs: "3.5rem", sm: "5rem" }, fontWeight: 700, color: "primary.main", lineHeight: 1, letterSpacing: "-0.03em" }}
      >
        404
      </Typography>
      <Typography variant="h1" sx={{ fontSize: "1.8rem", fontWeight: 700 }}>
        Page not found
      </Typography>
      <Typography color="text.secondary">
        The page you are looking for does not exist or has moved.
      </Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <Button component={RouterLink} to={home.to} variant="contained" sx={{ minHeight: 44 }}>
          {home.label}
        </Button>
        <Button component={RouterLink} to={`${base}/news`} variant="outlined" color="inherit" sx={{ minHeight: 44, borderColor: "divider" }}>
          Read the news
        </Button>
        <Button component={RouterLink} to={`${base}/climate`} variant="outlined" color="inherit" sx={{ minHeight: 44, borderColor: "divider" }}>
          Climate explorer
        </Button>
      </Box>
    </Box>
  );
}

export default NotFoundPage;
