import React, { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import { rankingUses, traitNotice } from "../../libs/selection";

// The "Ranking uses" line, plus the traits that do not take part in the ranking when there are any.
export default function RankingNotice({ ranking, cuts, targetsTo, targetsState, scoreTo, hide }) {
  const [open, setOpen] = useState(false);
  const notice = traitNotice(ranking.traits);
  const uses = rankingUses(ranking, cuts);
  if (hide) return null;
  if (notice.count === 0) {
    if (!uses) return null;
    return (
      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1 }}>
        <Typography variant="body2" color="text.secondary">{uses}</Typography>
        <Button size="small" component={RouterLink} to={targetsTo} state={targetsState} sx={{ minHeight: 44 }}>Edit targets</Button>
      </Box>
    );
  }
  return (
    <Alert
      severity="info"
      sx={{ alignItems: "center" }}
      action={
        <Button color="inherit" size="small" aria-expanded={open} aria-controls="ranking-notice-lines" onClick={() => setOpen((o) => !o)} sx={{ minHeight: 44 }}>
          Details
        </Button>
      }
    >
      {uses && <Typography variant="body2">{uses}</Typography>}
      <Typography variant="body2">{`${notice.count} ${notice.count === 1 ? "trait" : "traits"} not part of this ranking.`}</Typography>
      {open && (
        <Box id="ranking-notice-lines" component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
          {notice.lines.map((l) => (
            <li key={l.traitId}><Typography variant="body2">{l.text}</Typography></li>
          ))}
        </Box>
      )}
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mt: 0.5 }}>
        <Button size="small" component={RouterLink} to={targetsTo} state={targetsState} sx={{ minHeight: 44 }}>Edit targets</Button>
        {notice.hasNoValues && <Button size="small" component={RouterLink} to={scoreTo} state={targetsState} sx={{ minHeight: 44 }}>Score plants</Button>}
      </Box>
    </Alert>
  );
}
