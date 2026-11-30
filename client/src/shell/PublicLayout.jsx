import React, { useState } from "react";
import { Link as RouterLink, Outlet, useLocation } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Divider from "@mui/material/Divider";
import Drawer from "@mui/material/Drawer";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import List from "@mui/material/List";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import MenuIcon from "@mui/icons-material/Menu";
import CloseIcon from "@mui/icons-material/Close";
import useAuth from "../hooks/useAuth";
import SeedsBankLogo from "./SeedsBank.png";
import { TOUCH_TARGET } from "./constants";

const PUBLIC_LINKS = [
  { to: "/about", label: "About" },
  { to: "/news", label: "News" },
  { to: "/climate", label: "Climate" },
];

const widthSx = { maxWidth: 1040, mx: "auto", px: { xs: 2, sm: 3.5 } };

function Logo({ to }) {
  return (
    <Link
      component={RouterLink}
      to={to}
      underline="none"
      color="text.primary"
      sx={{ display: "inline-flex", alignItems: "center", gap: 1.25, minHeight: TOUCH_TARGET }}
    >
      <img src={SeedsBankLogo} alt="" width={32} height={32} />
      <Typography component="span" sx={{ fontWeight: 700, fontSize: "1.05rem" }}>
        Seeds Bank
      </Typography>
    </Link>
  );
}

// The public site frame (landing, About, News, Climate, sign in, sign up):
// a sticky header, the page, and a footer. A signed-in visitor sees "Open the
// app" instead of Sign in / Create account.
function PublicLayout() {
  const { activeUser } = useAuth();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const { pathname } = useLocation();
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const isActive = (to) => pathname === to || pathname.startsWith(`${to}/`);
  // "/" sends a signed-in visitor straight to the app, so the logo goes to /welcome for them.
  const homeTo = activeUser ? "/welcome" : "/";
  const closeDrawer = () => setIsDrawerOpen(false);

  const authButtons = (stacked) =>
    activeUser ? (
      <Button component={RouterLink} to="/app" variant="contained" sx={{ minHeight: TOUCH_TARGET }} onClick={closeDrawer}>
        Open the app
      </Button>
    ) : (
      <>
        <Button component={RouterLink} to="/signin" sx={{ minHeight: TOUCH_TARGET }} onClick={closeDrawer}>
          Sign in
        </Button>
        <Button
          component={RouterLink}
          to="/signup"
          variant="contained"
          sx={{ minHeight: TOUCH_TARGET }}
          onClick={closeDrawer}
          fullWidth={stacked}
        >
          Create account
        </Button>
      </>
    );

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", bgcolor: "background.default", color: "text.primary" }}>
      <Box
        component="a"
        href="#main"
        sx={{
          position: "absolute",
          left: 8,
          top: -64,
          zIndex: (t) => t.zIndex.tooltip + 1,
          bgcolor: "background.paper",
          color: "text.primary",
          border: "2px solid var(--color-primary)",
          borderRadius: 1,
          px: 2,
          py: 1,
          minHeight: 44,
          display: "inline-flex",
          alignItems: "center",
          "&:focus": { top: 8 },
        }}
      >
        Skip to main content
      </Box>
      <Box
        component="header"
        sx={{ position: "sticky", top: 0, zIndex: (t) => t.zIndex.appBar, bgcolor: "background.default", borderBottom: "1px solid var(--color-divider)" }}
      >
        <Box sx={{ ...widthSx, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5, minHeight: 64 }}>
          <Logo to={homeTo} />
          {isMobile ? (
            <IconButton onClick={() => setIsDrawerOpen(true)} aria-label="Open menu" sx={{ width: TOUCH_TARGET, height: TOUCH_TARGET }}>
              <MenuIcon />
            </IconButton>
          ) : (
            <Box component="nav" aria-label="Site navigation" sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
              {PUBLIC_LINKS.map((link) => (
                <Link
                  key={link.to}
                  component={RouterLink}
                  to={link.to}
                  underline="none"
                  aria-current={isActive(link.to) ? "page" : undefined}
                  sx={{
                    display: "inline-flex",
                    alignItems: "center",
                    minHeight: TOUCH_TARGET,
                    px: 0.75,
                    color: isActive(link.to) ? "primary.main" : "text.primary",
                    fontWeight: isActive(link.to) ? 700 : 400,
                    "&:hover": { color: "primary.main" },
                  }}
                >
                  {link.label}
                </Link>
              ))}
              <Divider orientation="vertical" flexItem sx={{ my: 1.5 }} />
              {authButtons(false)}
            </Box>
          )}
        </Box>
      </Box>

      <Box component="main" id="main" tabIndex={-1} sx={{ ...widthSx, width: "100%", flex: 1, outline: "none" }}>
        <Outlet />
      </Box>

      <Box component="footer" sx={{ mt: 2.5, borderTop: "1px solid var(--color-divider)", bgcolor: "background.paper" }}>
        <Box
          sx={{
            ...widthSx,
            py: 3,
            display: "grid",
            gridTemplateColumns: { xs: "1fr", sm: "1.3fr 1fr 1fr" },
            gap: 2.5,
            fontSize: "0.9rem",
          }}
        >
          <Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.75 }}>
              <img src={SeedsBankLogo} alt="" width={24} height={24} />
              <Typography component="span" sx={{ fontWeight: 700 }}>Seeds Bank</Typography>
            </Box>
            <Typography variant="body2" color="text.secondary">
              A workbench for plant breeders. Projects, lines, fields and work logs in one place.
            </Typography>
          </Box>
          <Box component="nav" aria-label="Footer site links" sx={{ display: "grid", alignContent: "start" }}>
            <Typography component="h2" sx={footHeadingSx}>Site</Typography>
            <FootLink to={homeTo}>Home</FootLink>
            {PUBLIC_LINKS.map((link) => (
              <FootLink key={link.to} to={link.to}>{link.label}</FootLink>
            ))}
          </Box>
          <Box component="nav" aria-label="Footer account links" sx={{ display: "grid", alignContent: "start" }}>
            <Typography component="h2" sx={footHeadingSx}>{activeUser ? "Your account" : "Account"}</Typography>
            {activeUser ? (
              <FootLink to="/app">Open the app</FootLink>
            ) : (
              <>
                <FootLink to="/signin">Sign in</FootLink>
                <FootLink to="/signup">Create account</FootLink>
              </>
            )}
          </Box>
        </Box>
      </Box>

      <Drawer anchor="right" open={isDrawerOpen} onClose={closeDrawer}>
        <Box sx={{ width: 260, maxWidth: "85vw", pb: "env(safe-area-inset-bottom)" }} role="presentation">
          <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", pl: 2, pr: 0.5, minHeight: 56 }}>
            <Typography component="span" sx={{ fontWeight: 700 }}>Menu</Typography>
            <IconButton onClick={closeDrawer} aria-label="Close menu" sx={{ width: TOUCH_TARGET, height: TOUCH_TARGET }}>
              <CloseIcon />
            </IconButton>
          </Box>
          <List component="nav" aria-label="Site navigation">
            <ListItemButton component={RouterLink} to={homeTo} onClick={closeDrawer} sx={{ minHeight: TOUCH_TARGET }}>
              <ListItemText primary="Home" />
            </ListItemButton>
            {PUBLIC_LINKS.map((link) => (
              <ListItemButton
                key={link.to}
                component={RouterLink}
                to={link.to}
                selected={isActive(link.to)}
                aria-current={isActive(link.to) ? "page" : undefined}
                onClick={closeDrawer}
                sx={{ minHeight: TOUCH_TARGET }}
              >
                <ListItemText primary={link.label} />
              </ListItemButton>
            ))}
          </List>
          <Divider />
          <Box sx={{ display: "grid", gap: 1, p: 2 }}>{authButtons(true)}</Box>
        </Box>
      </Drawer>
    </Box>
  );
}

const footHeadingSx = {
  fontSize: "0.78rem",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.07em",
  color: "text.secondary",
  mb: 0.75,
};

function FootLink({ to, children }) {
  return (
    <Link
      component={RouterLink}
      to={to}
      underline="hover"
      color="text.primary"
      sx={{ display: "flex", alignItems: "center", minHeight: TOUCH_TARGET }}
    >
      {children}
    </Link>
  );
}

export default PublicLayout;
