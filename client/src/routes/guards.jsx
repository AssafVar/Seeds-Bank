import React from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import useAuth from "../hooks/useAuth";
import { isOfflineCapable } from "../offline/routeModes";
import { DEFAULT_APP_PATH, safeAppPath } from "./returnTo";

// Layout-route guards. They render <Navigate> (never navigate() during render)
// and never render their children while access is denied, so a protected page
// does not mount and fire its API calls. Hiding UI is not security; the server
// enforces every rule again.

export function RequireAuth() {
  const { activeUser, isReady } = useAuth();
  const location = useLocation();
  if (!isReady) return null;
  if (!activeUser) {
    return <Navigate to="/signin" replace state={{ from: location }} />;
  }
  // The token ran out but the person is inside the 3 day offline window: only
  // offline-capable routes open. Everything else asks them to sign in (a page
  // that mounted would fire calls that get a 401 and wipe the session).
  if (activeUser.expired && !isOfflineCapable(location.pathname)) {
    return <Navigate to="/signin" replace state={{ from: location }} />;
  }
  return <Outlet />;
}

// Nest inside RequireAuth. activeUser.isAdmin is read from browser storage, so
// this only decides what the UI shows; the server's AdminOnly policy decides.
export function RequireAdmin() {
  const { activeUser } = useAuth();
  if (!activeUser?.isAdmin) {
    return <Navigate to={DEFAULT_APP_PATH} replace />;
  }
  return <Outlet />;
}

// For the landing, sign-in and sign-up pages: a signed-in user goes to where
// they were headed (a validated /app path from router state) or to the app
// home. Signing in lands here too, so this is what sends them onward.
export function SignedOutOnly() {
  const { activeUser } = useAuth();
  const location = useLocation();
  // An expired session counts as signed out here, so the sign-in page opens.
  if (activeUser && !activeUser.expired) {
    return <Navigate to={safeAppPath(location.state?.from) ?? DEFAULT_APP_PATH} replace />;
  }
  return <Outlet />;
}
