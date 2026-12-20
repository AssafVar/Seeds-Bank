import React from "react";
import Box from "@mui/material/Box";
import useConnectivity from "../../hooks/useConnectivity";
import useOfflineAvailable from "../../hooks/useOfflineAvailable";
import useOfflineData from "../../hooks/useOfflineData";
import { statusSlotSx } from "../../styles/offlineStyle";
import OfflineChip from "./OfflineChip";
import SyncChip from "./SyncChip";

// The one status slot in a header, right-aligned beside the close button. One
// thing shows at a time:
//   1. the sync chip, when something waits on this phone, needs a sign-in or
//      needs attention (it is a button that opens the "On this phone" sheet),
//   2. else the plain Offline chip while there is no signal and this phone can
//      keep offline data (photos cannot send anyway, so `children` step aside),
//   3. else `children` (PR 5's upload chip).
export default function StatusSlot({ children = null }) {
  const { status } = useConnectivity();
  const { available } = useOfflineAvailable();
  const { chip, openSheet } = useOfflineData();
  if (chip) {
    return (
      <Box data-testid="status-slot" sx={statusSlotSx}>
        <SyncChip chip={chip} onOpen={openSheet} />
      </Box>
    );
  }
  if (status === "offline" && available) {
    return (
      <Box data-testid="status-slot" sx={statusSlotSx}>
        <OfflineChip />
      </Box>
    );
  }
  return children;
}
