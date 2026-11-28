import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import LayersOutlinedIcon from "@mui/icons-material/LayersOutlined";
import { panelSx, sectionTitleSx } from "../../styles/appHomeStyle";

// Reserved for "Plants to rank / lines to cross / open observations". Until the
// server sends `work`, it shows the placeholder.
export default function WorkSlot({ work = null }) {
  void work;
  return (
    <section aria-labelledby="home-work">
      <Typography id="home-work" variant="h2" sx={sectionTitleSx}>
        Work
      </Typography>
      <Box sx={{ ...panelSx, mt: 1.25, p: 2, display: "flex", gap: 1.5, borderStyle: "dashed", color: "text.secondary" }}>
        <LayersOutlinedIcon aria-hidden />
        <Typography variant="body2">
          <b>Work · soon:</b> Plants to rank, lines to cross and open observations will collect here once those steps exist.
        </Typography>
      </Box>
    </section>
  );
}
