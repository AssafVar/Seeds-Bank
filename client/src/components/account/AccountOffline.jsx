import React, { useRef, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import useOfflineBundles from "../../hooks/useOfflineBundles";
import useOfflineData from "../../hooks/useOfflineData";
import { focusRing } from "../../styles/offlineStyle";
import RemoveBundleDialog from "../offline/RemoveBundleDialog";

// "Offline on this phone": how many populations are saved here and one button to remove them all. It only
// touches the saved copies of the signed-in account: values and photos waiting to send are never removed
// (they stay, and the line says so). It makes no server call, so it also works when the signal drops.
export default function AccountOffline() {
  const bundles = useOfflineBundles();
  const { summary } = useOfflineData();
  const [confirming, setConfirming] = useState(false);
  const [failed, setFailed] = useState(false);
  const lineRef = useRef(null);
  const k = bundles.list.length;
  const waiting = summary.waiting + summary.attention;
  return (
    <Box sx={{ display: "grid", gap: 1.25 }}>
      <Typography ref={lineRef} tabIndex={-1} sx={{ outline: "none" }}>
        {k === 0 ? "No populations are available offline." : `${k} ${k === 1 ? "population is" : "populations are"} available offline.`}
      </Typography>
      {waiting > 0 && (
        <Typography variant="body2" color="text.secondary">
          {`${waiting} ${waiting === 1 ? "item is" : "items are"} waiting to send and will stay.`}
        </Typography>
      )}
      {failed && (
        <Typography role="alert" variant="body2" sx={{ color: "error.main" }}>Could not remove. Try again.</Typography>
      )}
      {k > 0 && (
        <Box>
          <Button onClick={() => setConfirming(true)} sx={{ minHeight: 44, minWidth: 44, ...focusRing }}>
            Remove all from this phone
          </Button>
        </Box>
      )}
      {confirming && (
        <RemoveBundleDialog
          name=""
          count={k}
          onKeep={() => setConfirming(false)}
          onRemove={async () => {
            setConfirming(false);
            setFailed(false);
            try {
              await bundles.removeAll();
            } catch (e) {
              setFailed(true);
            }
            lineRef.current?.focus();
          }}
        />
      )}
    </Box>
  );
}
