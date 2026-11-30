import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Typography from "@mui/material/Typography";
import { formatLogDate } from "../../../libs/season.js";
import { fieldPagePath, formatHours } from "../../../libs/fieldBoard.js";
import { initials } from "../WorkLogFeed.jsx";
import { boardCardSx } from "./boardStyles.js";

// The latest work across fields: worker, date, note, field and hours. Each
// row opens the field's journal.
export default function RecentWorkCard({ logs = [], title = "Recent work", showProject = false, today = new Date() }) {
  return (
    <Box component="section" aria-labelledby="board-recent-work" sx={boardCardSx}>
      <Typography id="board-recent-work" variant="h2" component="h2" sx={{ mb: 0.5 }}>
        {title}
      </Typography>
      {logs.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No work logged yet. Log hours from a field's journal.
        </Typography>
      ) : (
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0 }}>
          {logs.map((l) => {
            const where = [l.topFieldId !== l.fieldId ? `${l.topFieldName} › ${l.fieldName}` : l.fieldName, showProject ? l.projectName : null, formatHours(l.hoursWorked)]
              .filter(Boolean)
              .join(" · ");
            return (
              <Box component="li" key={l.id} sx={{ borderBottom: 1, borderColor: "divider", "&:last-child": { borderBottom: 0 } }}>
                <Box
                  component={RouterLink}
                  to={fieldPagePath(l.projectId, l.topFieldId, { fieldId: l.fieldId, tab: "journal" })}
                  sx={{
                    display: "grid",
                    gridTemplateColumns: "auto minmax(0,1fr)",
                    gap: 1.25,
                    alignItems: "start",
                    py: 1,
                    minHeight: 44,
                    color: "text.primary",
                    textDecoration: "none",
                    "&:hover .work-worker, &:focus-visible .work-worker": { textDecoration: "underline" },
                    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2, borderRadius: 1 },
                  }}
                >
                  <Box aria-hidden="true" sx={{ width: 30, height: 30, borderRadius: "50%", bgcolor: "action.selected", color: "primary.main", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12 }}>
                    {initials(l.workerName)}
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography component="div" sx={{ wordBreak: "break-word" }}>
                      <Box component="span" className="work-worker" sx={{ fontWeight: 700 }}>
                        {l.workerName}
                      </Box>
                      <Box component="span" sx={{ color: "text.secondary" }}>
                        {" "}
                        · {formatLogDate(l.workDate, today)}
                      </Box>
                    </Typography>
                    {l.note && (
                      <Typography variant="body2" sx={{ wordBreak: "break-word", whiteSpace: "pre-line" }}>
                        {l.note}
                      </Typography>
                    )}
                    <Typography variant="caption" color="text.secondary" component="div" sx={{ wordBreak: "break-word" }}>
                      {where}
                    </Typography>
                  </Box>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
