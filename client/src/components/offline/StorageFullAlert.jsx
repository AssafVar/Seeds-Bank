import React, { useEffect, useRef, useState } from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import { focusRing } from "../../styles/offlineStyle";
import FreeSpaceDialog from "./FreeSpaceDialog";

// "This phone is full." Mounted by whatever tried to write to the phone's store
// (PR 7 mounts it in the Score session). The write that failed was NOT saved
// and the queue is untouched, and the words say so. It takes focus because it
// blocks a save. `onRetry` re-runs the same save.
//   waiting  how many items are already waiting on the phone (they are safe)
//   variant  "value" (a score) or "prepare" (making a project available offline)
export default function StorageFullAlert({ waiting = 0, onRetry, variant = "value", sx }) {
  const alertRef = useRef(null);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    alertRef.current?.focus();
  }, []);

  const headline = variant === "prepare" ? "Not enough space on this phone to use this project offline." : "This phone is full, so this value was not saved.";
  const safe =
    waiting > 0
      ? `Your ${waiting} waiting ${waiting === 1 ? "item is" : "items are"} safe. Free up space, then tap Try again.`
      : "Nothing is waiting yet. Free up space, then tap Try again.";

  return (
    <>
      <Alert
        ref={alertRef}
        severity="error"
        role="alert"
        tabIndex={-1}
        sx={{ alignItems: "center", flexWrap: "wrap", outline: "none", "& .MuiAlert-message": { flex: 1, minWidth: 200 }, "& .MuiAlert-action": { ml: "auto" }, ...focusRing, ...sx }}
        action={
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, justifyContent: "flex-end" }}>
            <Button color="inherit" onClick={onRetry} sx={{ minHeight: 44, ...focusRing }}>
              Try again
            </Button>
            <Button color="inherit" onClick={() => setHelpOpen(true)} sx={{ minHeight: 44, ...focusRing }}>
              How to free space
            </Button>
          </Box>
        }
      >
        <div>{headline}</div>
        <div>{safe}</div>
      </Alert>
      <FreeSpaceDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  );
}
