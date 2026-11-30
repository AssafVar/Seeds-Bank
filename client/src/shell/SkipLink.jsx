import React from "react";
import Box from "@mui/material/Box";

// "Skip to main content": the first tab stop on every page. It moves focus to
// <main id="main" tabIndex={-1}> without putting #main into the URL.
export default function SkipLink() {
  return (
    <Box
      component="a"
      href="#main"
      onClick={(e) => {
        const main = document.getElementById("main");
        if (!main) return;
        e.preventDefault();
        main.focus();
        if (typeof main.scrollIntoView === "function") main.scrollIntoView({ block: "start" });
      }}
      sx={{
        position: "absolute",
        left: 8,
        top: -64,
        zIndex: (t) => t.zIndex.tooltip + 1,
        bgcolor: "background.paper",
        color: "text.primary",
        border: "2px solid var(--color-primary)",
        borderRadius: 1,
        px: 2,
        py: 1,
        minHeight: 44,
        display: "inline-flex",
        alignItems: "center",
        "&:focus": { top: 8 },
        "&:focus-visible": { outline: "2px solid var(--color-primary)", outlineOffset: 2 },
      }}
    >
      Skip to main content
    </Box>
  );
}
