import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { attentionLine, fieldPagePath } from "../../../libs/fieldBoard.js";
import { boardCardSx } from "./boardStyles.js";

const title = (count) => {
  if (!count) return "Needs a look";
  return `${count} ${count === 1 ? "field needs" : "fields need"} a look`;
};

// The planted fields that need a look: past or near harvest, or sown without
// a sowing date or a variety. Each item opens the field's Season & data tab.
export default function AttentionCard({ count = 0, items = [], showProject = false }) {
  return (
    <Box component="section" aria-labelledby="board-attention" sx={{ ...boardCardSx, borderColor: count ? "warning.main" : "divider" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: count ? 0.5 : 0.75 }}>
        <WarningAmberIcon fontSize="small" aria-hidden="true" sx={{ color: count ? "warning.main" : "text.secondary" }} />
        <Typography id="board-attention" variant="h2" component="h2">
          {title(count)}
        </Typography>
      </Box>
      {count === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Nothing needs a look right now.
        </Typography>
      ) : (
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {items.map((a) => {
            const context = [a.topFieldId !== a.fieldId ? a.topFieldName : null, showProject ? a.projectName : null].filter(Boolean).join(" · ");
            return (
              <Box component="li" key={a.fieldId} sx={{ py: 0.75, borderBottom: 1, borderColor: "divider", "&:last-child": { borderBottom: 0 } }}>
                <Link
                  component={RouterLink}
                  to={fieldPagePath(a.projectId, a.topFieldId, { fieldId: a.fieldId, tab: "data" })}
                  underline="hover"
                  color="inherit"
                  sx={{ display: "flex", alignItems: "center", minHeight: 44, fontWeight: 600, wordBreak: "break-word" }}
                >
                  {attentionLine(a.codes, a.fieldName)}
                </Link>
                {context && (
                  <Typography variant="caption" color="text.secondary" component="div">
                    {context}
                  </Typography>
                )}
              </Box>
            );
          })}
        </Box>
      )}
      {count > items.length && (
        <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.75 }}>
          Showing the {items.length} most urgent of {count}.
        </Typography>
      )}
    </Box>
  );
}
