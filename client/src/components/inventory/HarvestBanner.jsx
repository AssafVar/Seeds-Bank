import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import EventAvailableOutlinedIcon from "@mui/icons-material/EventAvailableOutlined";

// On Inventory while some harvests still need a seed count.
export default function HarvestBanner({ count, to }) {
  return (
    <Paper variant="outlined" sx={{ borderRadius: 3, p: 1.5, borderLeft: 4, borderLeftColor: "secondary.main", display: "flex", flexDirection: { xs: "column", sm: "row" }, alignItems: { xs: "stretch", sm: "center" }, gap: 1.5 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flex: 1, minWidth: 0 }}>
        <EventAvailableOutlinedIcon color="secondary" aria-hidden="true" />
        <Typography sx={{ fontWeight: 600 }}>{count === 1 ? "1 lot needs a seed count." : `${count.toLocaleString()} lots need a seed count.`}</Typography>
      </Box>
      <Button variant="contained" component={RouterLink} to={to} sx={{ minHeight: 44, width: { xs: "100%", sm: "auto" } }}>Open Harvest day</Button>
    </Paper>
  );
}
