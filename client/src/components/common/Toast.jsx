import React, { useCallback, useState } from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";
import Snackbar from "@mui/material/Snackbar";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";

// A short confirmation after something is saved or deleted, for when the panel
// that did it has already closed. Errors use severity "error", stay longer and
// are announced assertively. `duration` (ms) overrides the default. `toast.action` ({ label, onClick }) adds a button such as Undo.
export function useToast() {
  const [toast, setToast] = useState(null);
  const showToast = useCallback((message, severity = "success", action = null, duration = null) => {
    setToast({ message, severity, action, duration, key: Date.now() });
  }, []);
  const closeToast = useCallback(() => setToast(null), []);
  return { toast, showToast, closeToast };
}

// `lift` (px) raises it on a phone above a sticky bar or sheet footer.
export default function Toast({ toast, onClose, lift = 0 }) {
  const isError = toast?.severity === "error";
  return (
    <Snackbar
      key={toast?.key ?? "none"}
      open={Boolean(toast)}
      autoHideDuration={toast?.duration ?? (isError || toast?.action ? 8000 : 4000)}
      onClose={(e, reason) => {
        if (reason !== "clickaway") onClose();
      }}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      // Clear the phone bottom tab bar.
      sx={{ bottom: { xs: `calc(${BOTTOM_NAV_HEIGHT + 16 + lift}px + env(safe-area-inset-bottom))`, sm: 24 } }}
    >
      {toast ? (
        <Alert
          severity={toast.severity}
          variant="filled"
          onClose={toast.action ? undefined : onClose}
          action={
            toast.action ? (
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  onClose();
                  toast.action.onClick();
                }}
                sx={{ minHeight: 44, fontWeight: 700 }}
              >
                {toast.action.label}
              </Button>
            ) : undefined
          }
          role={isError ? "alert" : "status"}
          sx={{ width: "100%", alignItems: "center", "& .MuiAlert-action": { pt: 0 } }}
        >
          {toast.message}
        </Alert>
      ) : (
        <span />
      )}
    </Snackbar>
  );
}
