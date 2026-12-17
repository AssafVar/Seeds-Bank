import React from "react";
import Box from "@mui/material/Box";
import useConnectivity from "../../hooks/useConnectivity";
import useOfflineAvailable from "../../hooks/useOfflineAvailable";
import { statusSlotSx } from "../../styles/offlineStyle";
import OfflineChip from "./OfflineChip";

// The one status slot in a header, right-aligned beside the close button. While
// there is no signal and this phone can keep offline data, the Offline chip
// takes the slot (photos cannot send anyway, so `children`, the upload chip,
// steps aside). Otherwise `children` render as they are. PR 7 puts the sync
// states in this same slot.
export default function StatusSlot({ children = null }) {
  const { status } = useConnectivity();
  const { available } = useOfflineAvailable();
  if (status === "offline" && available) {
    return (
      <Box data-testid="status-slot" sx={statusSlotSx}>
        <OfflineChip />
      </Box>
    );
  }
  return children;
}
