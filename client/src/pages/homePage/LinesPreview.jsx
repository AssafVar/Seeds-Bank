import React from "react";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import CheckIcon from "@mui/icons-material/Check";
import { cardSx } from "../../styles/publicStyle";

// A static picture of the lines table, made-up data. It is not interactive and
// reads nothing from the server.
const LINES = [
  { name: "RM-114", gen: "F5", weight: "82 g", stable: true },
  { name: "RM-118", gen: "F4", weight: "76 g", stable: true },
  { name: "SB-207", gen: "F3", weight: "91 g", stable: false },
  { name: "SB-221", gen: "F2", weight: "68 g", stable: false },
];

const cellSx = { py: 1.1, px: 1.25, borderBottom: "1px solid var(--color-divider)", fontSize: "0.88rem" };
const headSx = {
  py: 1,
  px: 1.25,
  borderBottom: "1px solid var(--color-divider)",
  fontSize: "0.72rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "text.secondary",
  textAlign: "left",
};

function LinesPreview() {
  return (
    <Box component="figure" sx={{ m: 0, ...cardSx, overflow: "hidden" }}>
      <Box
        component="figcaption"
        sx={{ px: 1.5, py: 1, bgcolor: "var(--color-surface-2)", borderBottom: "1px solid var(--color-divider)", fontSize: "0.8rem", color: "text.secondary" }}
      >
        Example data · Tomato 2026 · Lines
      </Box>
      <Box sx={{ overflowX: "auto" }}>
        <Box component="table" sx={{ borderCollapse: "collapse", width: "100%" }}>
          <thead>
            <tr>
              <Box component="th" scope="col" sx={headSx}>Line</Box>
              <Box component="th" scope="col" sx={headSx}>Gen</Box>
              <Box component="th" scope="col" sx={{ ...headSx, textAlign: "right" }}>Weight</Box>
              <Box component="th" scope="col" sx={headSx}>Status</Box>
            </tr>
          </thead>
          <tbody>
            {LINES.map((line) => (
              <tr key={line.name}>
                <Box component="td" sx={cellSx}>
                  <Typography component="span" sx={{ fontWeight: 700, fontSize: "inherit" }}>{line.name}</Typography>
                </Box>
                <Box component="td" sx={cellSx}>{line.gen}</Box>
                <Box component="td" sx={{ ...cellSx, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{line.weight}</Box>
                <Box component="td" sx={cellSx}>
                  {line.stable ? (
                    <Chip
                      size="small"
                      icon={<CheckIcon />}
                      label="Stable"
                      sx={{
                        fontWeight: 600,
                        bgcolor: "var(--color-primary-tint)",
                        border: "1px solid var(--color-primary)",
                        color: (t) => (t.palette.mode === "dark" ? t.palette.primary.main : t.palette.primary.dark),
                        "& .MuiChip-icon": { color: "inherit" },
                      }}
                    />
                  ) : (
                    <Chip size="small" label="Selecting" variant="outlined" sx={{ fontWeight: 600 }} />
                  )}
                </Box>
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
    </Box>
  );
}

export default LinesPreview;
