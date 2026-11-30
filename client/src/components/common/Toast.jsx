import React, { useCallback, useState } from "react";
import Alert from "@mui/material/Alert";
import Snackbar from "@mui/material/Snackbar";
import { BOTTOM_NAV_HEIGHT } from "../../shell/constants";

// A short confirmation after something is saved or deleted, for when the panel
// that did it has already closed. Errors use severity "error", stay longer and
// are announced assertively.
export function useToast() {
  const [toast, setToast] = useState(null);
  const showToast = useCallback((message, severity = "success") => {
    setToast({ message, severity, key: Date.now() });
  }, []);
  const closeToast = useCallback(() => setToast(null), []);
  return { toast, showToast, closeToast };
}

export default function Toast({ toast, onClose }) {
  const isError = toast?.severity === "error";
  return (
    <Snackbar
      key={toast?.key ?? "none"}
      open={Boolean(toast)}
      autoHideDuration={isError ? 8000 : 4000}
      onClose={(e, reason) => {
        if (reason !== "clickaway") onClose();
      }}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      // Clear the phone bottom tab bar.
      sx={{ bottom: { xs: `calc(${BOTTOM_NAV_HEIGHT + 16}px + env(safe-area-inset-bottom))`, sm: 24 } }}
    >
      {toast ? (
        <Alert
          severity={toast.severity}
          variant="filled"
          onClose={onClose}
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
