import React from "react";
import { Outlet, useLocation } from "react-router-dom";
import Box from "@mui/material/Box";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import PageErrorBoundary from "../components/common/PageErrorBoundary";
import BottomNav from "./BottomNav";
import Rail from "./Rail";
import { BOTTOM_NAV_HEIGHT } from "./constants";

// The signed-in app frame: a rail on tablet/desktop, a bottom bar on phones, and
// a full-width content area with 24px gutters (16px on phones).
function AppShell() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const { pathname } = useLocation();

  return (
    <Box sx={{ display: "flex", minHeight: "100vh", bgcolor: "background.default", color: "text.primary" }}>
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
      {!isPhone && <Rail />}
      <Box
        component="main"
        id="main"
        tabIndex={-1}
        sx={{
          flex: 1,
          minWidth: 0,
          px: { xs: 2, sm: 3 },
          pt: { xs: 2, sm: 3 },
          // Responsive (not a plain value): MUI emits responsive keys as media-query
          // rules, which would override a plain pb and let the bottom bar cover content.
          pb: isPhone
            ? { xs: `calc(${BOTTOM_NAV_HEIGHT}px + env(safe-area-inset-bottom) + 16px)` }
            : { xs: 2, sm: 3 },
          outline: "none",
        }}
      >
        <PageErrorBoundary resetKey={pathname}>
          <Outlet />
        </PageErrorBoundary>
      </Box>
      {isPhone && <BottomNav />}
    </Box>
  );
}

export default AppShell;
