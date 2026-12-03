import React from "react";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { targetSummary } from "../../libs/targets";

// One line above both views about what the ranking will use. Names of traits
// that need input are buttons that jump to that trait's editor.
export default function TargetsSummary({ traits, onOpen }) {
  const s = targetSummary(traits);
  return (
    <Box role="status" sx={{ mb: 1.5, display: "grid", gap: 0.5 }}>
      <Typography sx={{ fontWeight: 600 }}>{s.headline}</Typography>
      {s.needs.length > 0 && (
        <Alert severity="warning" role="presentation" sx={{ alignItems: "center" }}>
          {s.needsText}{" "}
          {s.needs.map((t, i) => (
            <React.Fragment key={t.id}>
              {i > 0 && ", "}
              <Button size="small" onClick={() => onOpen(t)} sx={{ display: "inline", minHeight: 44, minWidth: 0, px: 0.5, mx: -0.5, py: 1.25, lineHeight: "inherit", textTransform: "none", fontWeight: 700, verticalAlign: "baseline" }}>
                {t.name}
              </Button>
            </React.Fragment>
          ))}
          .
        </Alert>
      )}
      <Typography variant="body2" color="text.secondary">{s.note}</Typography>
    </Box>
  );
}
