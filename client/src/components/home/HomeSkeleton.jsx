import React from "react";
import Box from "@mui/material/Box";
import Skeleton from "@mui/material/Skeleton";
import { panelSx } from "../../styles/appHomeStyle";

export default function HomeSkeleton() {
  return (
    <Box role="status" aria-label="Loading your projects" sx={{ display: "grid", gap: 2 }}>
      <Skeleton variant="text" width="45%" height={44} />
      <Skeleton variant="text" width="30%" />
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        <Skeleton variant="rounded" width={130} height={44} />
        <Skeleton variant="rounded" width={130} height={44} />
      </Box>
      <Box sx={{ ...panelSx, p: 2, display: "grid", gap: 1.5 }}>
        <Skeleton variant="text" />
        <Skeleton variant="text" />
        <Skeleton variant="text" />
      </Box>
    </Box>
  );
}
