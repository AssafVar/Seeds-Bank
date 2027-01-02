import React, { useLayoutEffect, useRef } from "react";
import { Outlet, useLocation } from "react-router-dom";
import Box from "@mui/material/Box";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme } from "@mui/material/styles";
import PageErrorBoundary from "../components/common/PageErrorBoundary";
import useAuth from "../hooks/useAuth";
import OfflineGate from "../components/offline/OfflineGate";
import OfflineDataProvider from "../components/offline/OfflineDataProvider";
import OfflineUiProvider from "../components/offline/OfflineUiProvider";
import SignInToSendBanner from "../components/offline/SignInToSendBanner";
import { aiRunStore } from "../libs/aiRunStore";
import PhotosProvider from "../components/photos/PhotosProvider.jsx";
import BottomNav from "./BottomNav";
import Rail from "./Rail";
import { BOTTOM_NAV_HEIGHT } from "./constants";
import SkipLink from "./SkipLink";
import UpdateAlert from "./UpdateAlert";
import { isScoreSessionPath } from "./scoreRoute";

// The signed-in app frame: a rail on tablet/desktop, a bottom bar on phones, and
// a full-width content area with 24px gutters (16px on phones).
function AppShell() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"), { noSsr: true });
  const { pathname } = useLocation();
  const { activeUser } = useAuth() ?? {};
  // The AI runs held in memory belong to the signed-in account: drop them at sign-out or when another person signs in.
  const userId = activeUser?.userId;
  const lastUser = useRef(userId);
  // A layout effect, so it runs before the children's own effects start reading the new person's runs.
  useLayoutEffect(() => {
    if (lastUser.current !== userId) aiRunStore.reset();
    lastUser.current = userId;
  }, [userId]);
  // A scoring session is a focused full-screen task: no bottom bar on phones.
  const showBottomNav = isPhone && !isScoreSessionPath(pathname);

  return (
    <OfflineUiProvider>
    <OfflineDataProvider key={activeUser?.userId ?? "signed-out"}>
    <PhotosProvider key={activeUser?.userId ?? "signed-out"}>
    <Box sx={{ display: "flex", minHeight: "100vh", bgcolor: "background.default", color: "text.primary" }}>
      <SkipLink />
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
          pb: showBottomNav
            ? { xs: `calc(${BOTTOM_NAV_HEIGHT}px + env(safe-area-inset-bottom) + 16px)` }
            : isPhone
              ? { xs: "calc(16px + env(safe-area-inset-bottom))" }
              : { xs: 2, sm: 3 },
          outline: "none",
        }}
      >
        <UpdateAlert />
        <SignInToSendBanner />
        <PageErrorBoundary resetKey={pathname}>
          <OfflineGate>
            <Outlet />
          </OfflineGate>
        </PageErrorBoundary>
      </Box>
      {showBottomNav && <BottomNav />}
    </Box>
    </PhotosProvider>
    </OfflineDataProvider>
    </OfflineUiProvider>
  );
}

export default AppShell;
