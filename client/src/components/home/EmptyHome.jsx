import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import GrassIcon from "@mui/icons-material/Grass";
import { panelSx } from "../../styles/appHomeStyle";
import ReferenceTeasers from "./ReferenceTeasers";

const STEPS = [
  ["Founders", "Add plants that have no parents, e.g. Roma VF."],
  ["First cross", "Pick a mother and a father. The generation is worked out for you."],
  ["Next rounds", "Cross or self the offspring and keep the best."],
];

export default function EmptyHome({ userName, onNewProject }) {
  const name = String(userName ?? "").trim();
  return (
    <Box sx={{ maxWidth: 880 }}>
      <Typography variant="h1" sx={{ fontSize: { xs: 26, md: 32 }, fontWeight: 700 }}>
        {name ? `Welcome, ${name}` : "Welcome"}
      </Typography>
      <Typography color="text.secondary" sx={{ mt: 0.5, mb: 2.25 }}>
        You have no projects yet.
      </Typography>
      <Box sx={{ ...panelSx, p: { xs: 2, md: 4 }, textAlign: "center" }}>
        <GrassIcon color="primary" sx={{ fontSize: 44 }} aria-hidden />
        <Typography variant="h2" sx={{ fontSize: 20, fontWeight: 700, mt: 1 }}>
          Start your first project
        </Typography>
        <Typography color="text.secondary" sx={{ maxWidth: 460, mx: "auto", mt: 1, mb: 2 }}>
          A project holds your lines, populations and plants. Name it after the crop and season you are breeding.
        </Typography>
        <Box sx={{ display: "flex", gap: 1, justifyContent: "center", flexWrap: "wrap" }}>
          <Button variant="contained" startIcon={<AddIcon />} onClick={onNewProject} sx={{ minHeight: 48 }}>
            New project
          </Button>
          <Button variant="outlined" component={RouterLink} to="/app/news" sx={{ minHeight: 48 }}>
            Read breeding news
          </Button>
        </Box>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "repeat(3, 1fr)" }, gap: 2, textAlign: "left", mt: 3 }}>
          {STEPS.map(([title, text], i) => (
            <Box key={title}>
              <Typography sx={{ fontWeight: 700 }}>
                {i + 1}. {title}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {text}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
      <ReferenceTeasers columns={2} />
    </Box>
  );
}
