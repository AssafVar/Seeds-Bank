import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { cardSx, sectionHeadingSx } from "../../styles/publicStyle";

const STEPS = [
  { title: "Create an account", description: "Sign up with an email and a password." },
  { title: "Start a project", description: "Name it and set the plant type you are breeding." },
  { title: "Log your plants", description: "Record line, generation and fruit or seed traits as they grow." },
  { title: "Cross promising lines", description: "Once a line is stable, cross it with another to make a new hybrid." },
];

function StartSteps() {
  return (
    <Box component="section" aria-labelledby="steps-heading" sx={{ ...cardSx, p: { xs: 2, sm: 3.5 }, display: "grid", gap: 2 }}>
      <Typography variant="h2" id="steps-heading" sx={sectionHeadingSx}>Start in four steps</Typography>
      <Box component="ol" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1.5, gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", md: "repeat(4, 1fr)" } }}>
        {STEPS.map((step, index) => (
          <Box component="li" key={step.title} sx={{ display: "grid", gap: 0.75, justifyItems: "start", alignContent: "start" }}>
            <Box
              aria-hidden="true"
              sx={{
                width: 28,
                height: 28,
                borderRadius: "50%",
                bgcolor: "primary.main",
                color: "primary.contrastText",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 700,
                fontSize: "0.85rem",
              }}
            >
              {index + 1}
            </Box>
            <Typography sx={{ fontWeight: 700 }}>{step.title}</Typography>
            <Typography color="text.secondary" sx={{ fontSize: "0.9rem" }}>{step.description}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

export default StartSteps;
