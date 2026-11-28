import React, { useEffect, useState } from "react";
import { Link as RouterLink, Outlet, useLocation } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Container from "@mui/material/Container";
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
import useAuth from "../hooks/useAuth";
import LoginModal from "../components/modals/RegisterModal";
import SeedsBankLogo from "./SeedsBank.png";
import { TOUCH_TARGET } from "./constants";

const PUBLIC_LINKS = [
  { to: "/about", label: "About" },
  { to: "/functionality", label: "Functionality" },
  { to: "/news", label: "News" },
  { to: "/climate", label: "Climate" },
];

// The public site frame (landing, About, Functionality, News, Climate): logo,
// links, and Login / Sign up, or "Open app" when signed in.
function PublicLayout() {
  const { activeUser } = useAuth();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const location = useLocation();
  const [isOpenModal, setIsOpenModal] = useState(false);
  const [isSignup, setIsSignup] = useState(false);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // A guard sent a signed-out visitor here with the page they wanted: ask them to log in.
  const wasRedirected = Boolean(location.state?.from);
  useEffect(() => {
    if (wasRedirected && !activeUser) {
      setIsSignup(false);
      setIsOpenModal(true);
    }
  }, [wasRedirected, activeUser]);

  const isActive = (to) => location.pathname === to || location.pathname.startsWith(`${to}/`);
  const homeActive = location.pathname === "/" || location.pathname === "/welcome";

  const openAuthModal = (signup) => {
    setIsSignup(signup);
    setIsOpenModal(true);
    setIsDrawerOpen(false);
  };

  const linkSx = (active) => ({
    fontSize: "1rem",
    whiteSpace: "nowrap",
    display: "inline-flex",
    alignItems: "center",
    minHeight: TOUCH_TARGET,
    color: active ? "primary.main" : "text.primary",
    fontWeight: active ? 700 : 400,
    "&:hover": { color: "primary.main" },
  });

  const authButtons = activeUser ? (
    <Button component={RouterLink} to="/app" variant="contained" sx={{ minHeight: TOUCH_TARGET }} onClick={() => setIsDrawerOpen(false)}>
      Open app
    </Button>
  ) : (
    <>
      <Button sx={{ minHeight: TOUCH_TARGET }} onClick={() => openAuthModal(false)}>Login</Button>
      <Button sx={{ minHeight: TOUCH_TARGET }} onClick={() => openAuthModal(true)}>Sign up</Button>
    </>
  );

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", color: "text.primary" }}>
      <Container>
        <Box
          component="header"
          sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", pt: 2, pb: 1.5, borderBottom: "1px solid var(--color-divider)" }}
        >
          <Link
            component={RouterLink}
            to={activeUser ? "/welcome" : "/"}
            underline="none"
            aria-current={homeActive ? "page" : undefined}
            sx={{ display: "flex", alignItems: "center", gap: 1.5, minHeight: TOUCH_TARGET }}
          >
            <img src={SeedsBankLogo} alt="" width={40} height={40} />
            <Typography variant="h6" component="span" sx={{ color: homeActive ? "primary.main" : "text.primary", fontWeight: homeActive ? 700 : 500 }}>
              Home
            </Typography>
          </Link>
          {isMobile ? (
            <IconButton onClick={() => setIsDrawerOpen(true)} aria-label="Open menu" sx={{ width: TOUCH_TARGET, height: TOUCH_TARGET }}>
              <MenuIcon />
            </IconButton>
          ) : (
            <Box component="nav" aria-label="Site navigation" sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
              {PUBLIC_LINKS.map((link) => (
                <Link
                  key={link.to}
                  component={RouterLink}
                  to={link.to}
                  underline="none"
                  aria-current={isActive(link.to) ? "page" : undefined}
                  sx={linkSx(isActive(link.to))}
                >
                  {link.label}
                </Link>
              ))}
              <Divider orientation="vertical" flexItem />
              {authButtons}
            </Box>
          )}
        </Box>
      </Container>
      <Box sx={{ pb: 4 }}>
        <Outlet />
      </Box>

      <Drawer anchor="right" open={isDrawerOpen} onClose={() => setIsDrawerOpen(false)}>
        <Box sx={{ width: 220 }} role="presentation">
          <List component="nav" aria-label="Site navigation">
            {PUBLIC_LINKS.map((link) => (
              <ListItemButton
                key={link.to}
                component={RouterLink}
                to={link.to}
                selected={isActive(link.to)}
                aria-current={isActive(link.to) ? "page" : undefined}
                onClick={() => setIsDrawerOpen(false)}
                sx={{ minHeight: TOUCH_TARGET }}
              >
                <ListItemText primary={link.label} />
              </ListItemButton>
            ))}
          </List>
          <Divider />
          <Box sx={{ display: "flex", justifyContent: "center", p: 1 }}>{authButtons}</Box>
        </Box>
      </Drawer>

      <LoginModal
        isOpenModal={isOpenModal}
        isSignup={isSignup}
        setIsSignup={setIsSignup}
        handleLogin={() => setIsOpenModal(false)}
      />
    </Box>
  );
}

export default PublicLayout;
