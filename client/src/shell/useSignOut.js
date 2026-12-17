import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../hooks/useAuth";
import useOfflineData from "../hooks/useOfflineData";

// Clears the session and goes to the landing page. When items wait on this phone
// for this account, a dialog asks first (Stay signed in / Send now / Sign out
// anyway); signing out never deletes them. `{ skipWarning: true }` is for a
// deleted account, which has nothing left to warn about.
export default function useSignOut() {
  const { onLogout } = useAuth();
  const navigate = useNavigate();
  const { confirmSignOut } = useOfflineData();
  return useCallback(
    (options) => {
      confirmSignOut(() => {
        navigate("/", { replace: true });
        onLogout();
      }, options?.skipWarning ? { skipWarning: true } : undefined);
    },
    [navigate, onLogout, confirmSignOut]
  );
}
