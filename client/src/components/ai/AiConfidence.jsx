import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { confidenceOf } from "../../libs/aiPlant";

// "Confidence: high" as a grey word and three grey bars. Never green or red: the model's confidence is its own
// guess and nobody has checked it. Renders nothing for a value it does not know.
export default function AiConfidence({ value }) {
  const c = confidenceOf(value);
  if (!c) return null;
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75 }}>
      <Box component="span" aria-hidden="true" sx={{ display: "inline-flex", alignItems: "flex-end", gap: "2px" }}>
        {[1, 2, 3].map((i) => (
          <Box key={i} component="span" sx={{ width: 5, height: 6 + i * 3, borderRadius: "1px", bgcolor: i <= c.level ? "text.secondary" : "divider" }} />
        ))}
      </Box>
      <Typography component="span" variant="body2" color="text.secondary">
        Confidence: {c.word.toLowerCase()}
      </Typography>
    </Box>
  );
}
