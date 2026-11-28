import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { greetingText, summaryLine } from "../../libs/homeFormat";
import QuickActions from "./QuickActions";

export default function HomeHeader({ now, userName, summary, isMobile, onNewProject }) {
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: isMobile ? "column" : "row",
        alignItems: isMobile ? "stretch" : "center",
        justifyContent: "space-between",
        gap: 1.5,
        flexWrap: "wrap",
      }}
    >
      <Box>
        <Typography variant="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
          {greetingText(now.getHours(), userName)}
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 0.5 }}>
          {summaryLine(now, summary.projectCount, summary.plantCount)}
        </Typography>
      </Box>
      <QuickActions projects={summary.projects} projectCount={summary.projectCount} isMobile={isMobile} onNewProject={onNewProject} />
    </Box>
  );
}
