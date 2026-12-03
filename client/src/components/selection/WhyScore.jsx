import React from "react";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { cutReasonText, roundScore, whyRows } from "../../libs/selection";
import ScoreBar from "./ScoreBar.jsx";

// "Why this score" for a ranked plant, "Why it was cut" for a cut one.
export default function WhyScore({ item, ranking, units, cut = false }) {
  if (cut) {
    return (
      <Box sx={{ display: "grid", gap: 0.5 }}>
        {item.cutReasons.map((r) => (
          <Typography key={`${r.traitId}-${r.rule}`} variant="body2">{cutReasonText(r)}</Typography>
        ))}
        <Typography variant="body2" color="text.secondary">Cut plants are not ranked.</Typography>
      </Box>
    );
  }
  const rows = whyRows(item, ranking, units);
  const score = roundScore(item.score);
  return (
    <Box sx={{ display: "grid", gap: 1.25 }}>
      {rows.map((r) => (
        <Box key={r.traitId} sx={{ display: "grid", gap: 0.25 }}>
          <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 700, minWidth: 0, overflowWrap: "anywhere" }}>{r.name}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>{`counts ${r.weight} of 5`}</Typography>
          </Box>
          {r.score === null ? (
            <Typography variant="body2" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <WarningAmberIcon fontSize="small" aria-hidden="true" />
              no value
            </Typography>
          ) : (
            <Typography variant="body2">{r.valueText}</Typography>
          )}
          <ScoreBar name={r.name} score={r.score} width={160} />
        </Box>
      ))}
      <Typography variant="body2" color="text.secondary">
        {score === null ? "No score yet: no value for the traits that count." : `Score ${score} out of 100: the traits above, mixed by how much each counts.`}
      </Typography>
      {item.incomplete && item.missing.length > 0 && (
        <Typography variant="body2" sx={{ display: "flex", gap: 0.5, alignItems: "flex-start" }}>
          <WarningAmberIcon fontSize="small" aria-hidden="true" />
          {`Missing: ${item.missing.map((m) => m.name).join(", ")}. This plant is ranked on the traits it has, below complete plants with the same score.`}
        </Typography>
      )}
    </Box>
  );
}
