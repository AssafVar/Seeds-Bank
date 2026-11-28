import React from "react";
import Alert from "@mui/material/Alert";
import Button from "@mui/material/Button";

export default function HomeError({ onRetry }) {
  return (
    <Alert
      severity="error"
      role="alert"
      action={
        <Button color="inherit" onClick={onRetry} sx={{ minHeight: 44 }}>
          Retry
        </Button>
      }
    >
      Could not load your projects. Check your connection and try again. Nothing was changed.
    </Alert>
  );
}
