import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";

// One anchored section of the account page: title and blurb on the left (above
// on phones), the controls on the right. The scroll margin keeps the heading
// clear of the sticky jump bar when a chip scrolls here.
export const JUMP_BAR_OFFSET = 64;

export default function AccountBlock({ id, title, description, danger = false, children }) {
  return (
    <Box
      component="section"
      id={id}
      aria-labelledby={`${id}-title`}
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "minmax(0,1fr)", md: "240px minmax(0,1fr)" },
        gap: { xs: 1.5, md: 4 },
        py: { xs: 2.5, md: 3 },
        borderBottom: 1,
        borderColor: "divider",
        "&:last-of-type": { borderBottom: 0 },
        scrollMarginTop: `${JUMP_BAR_OFFSET}px`,
      }}
    >
      <Box>
        <Typography id={`${id}-title`} component="h2" sx={{ fontSize: 16, fontWeight: 600, color: danger ? "error.main" : "text.primary" }}>
          {title}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          {description}
        </Typography>
      </Box>
      <Box sx={{ maxWidth: 460, minWidth: 0 }}>{children}</Box>
    </Box>
  );
}
