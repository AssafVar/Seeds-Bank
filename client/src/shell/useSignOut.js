import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import useAuth from "../hooks/useAuth";

// Clears the session and goes to the landing page.
export default function useSignOut() {
  const { onLogout } = useAuth();
  const navigate = useNavigate();
  return useCallback(() => {
    navigate("/", { replace: true });
    onLogout();
  }, [navigate, onLogout]);
}
