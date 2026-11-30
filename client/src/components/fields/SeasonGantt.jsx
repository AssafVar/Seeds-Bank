import React from "react";
import { Link as RouterLink } from "react-router-dom";
import Box from "@mui/material/Box";
import Link from "@mui/material/Link";
import Typography from "@mui/material/Typography";
import { statusLabel } from "../../libs/fieldStatus.js";
import { barSpan, formatShortDate, monthTicks, seasonRange, todayOffset } from "../../libs/season.js";

const LABEL_WIDTH = 150;

const barColor = (status, overdue) => {
  if (overdue) return "warning.main";
  if (status === "harvested") return "text.secondary";
  if (status === "sown") return "info.main";
  return "primary.main";
};

const datesText = (row) => {
  const sow = formatShortDate(row.sowing);
  const har = formatShortDate(row.harvest);
  if (sow && har) return `${sow} to ${har}`;
  if (sow) return `Sown ${sow}`;
  if (har) return `Harvest ${har}`;
  return "";
};

const rowDescription = (row) => {
  const parts = [row.label, statusLabel(row.status).toLowerCase()];
  if (row.sowing) parts.push(`sown ${formatShortDate(row.sowing)}`);
  if (row.harvest) parts.push(`harvest ${formatShortDate(row.harvest)}`);
  if (!row.sowing && !row.harvest) parts.push("no dates yet");
  if (row.overdue) parts.push("overdue");
  return parts.join(", ");
};

function GanttRow({ row, range, today, todayLeft }) {
  const span = row.headingOnly ? null : barSpan(row, range, today);
  const label = row.to ? (
    <Link component={RouterLink} to={row.to} underline="hover" color="inherit" sx={{ fontWeight: 700, fontSize: 13, display: "inline-flex", alignItems: "center", minHeight: 44, wordBreak: "break-word" }}>
      {row.label}
    </Link>
  ) : (
    <Typography component="span" sx={{ fontWeight: 700, fontSize: 13, wordBreak: "break-word" }}>
      {row.label}
    </Typography>
  );
  const planning = row.status === "planning" || !row.status;
  return (
    <Box
      role="listitem"
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "1fr", sm: `${LABEL_WIDTH}px 1fr` },
        alignItems: "center",
        columnGap: 1,
        py: { xs: 0.75, sm: 0 },
        minHeight: { sm: 40 },
        borderBottom: 1,
        borderColor: "divider",
      }}
    >
      <Box sx={{ minWidth: 0, pl: row.indent ? 1.75 : 0 }}>
        {label}
        {row.sub && (
          <Typography variant="caption" color="text.secondary" component="div">
            {row.sub}
          </Typography>
        )}
        {!row.headingOnly && datesText(row) && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ display: { xs: "block", sm: "none" } }}>
            {datesText(row)}
          </Typography>
        )}
      </Box>
      {row.headingOnly ? (
        <span />
      ) : (
        <Box
          role="img"
          aria-label={rowDescription(row)}
          sx={{ position: "relative", height: 18, bgcolor: "action.hover", borderRadius: "5px", my: { xs: 0.25, sm: 0 } }}
        >
          {span ? (
            <Box
              sx={{
                position: "absolute",
                top: 2,
                bottom: 2,
                left: `${span.left}%`,
                width: `${span.width}%`,
                borderRadius: "4px",
                bgcolor: planning && !row.overdue ? "transparent" : barColor(row.status, row.overdue),
                border: planning && !row.overdue ? "1.5px dashed" : "none",
                borderColor: "text.secondary",
                opacity: row.status === "harvested" ? 0.75 : 1,
              }}
            />
          ) : (
            <Typography variant="caption" color="text.secondary" sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", pl: 1, lineHeight: 1, border: "1px dashed", borderColor: "divider", borderRadius: "5px" }}>
              No dates yet
            </Typography>
          )}
          <Box aria-hidden="true" sx={{ position: "absolute", top: -3, bottom: -3, left: `${todayLeft}%`, width: "2px", bgcolor: "text.primary" }} />
        </Box>
      )}
      {row.overdue && (
        <Typography variant="caption" sx={{ gridColumn: { sm: 2 }, color: "warning.main", fontWeight: 700 }}>
          Overdue
        </Typography>
      )}
    </Box>
  );
}

// A season board: one row per field with a bar from sowing to harvest, month
// ticks and a line for today. Built from divs, positioned in percent. Each bar
// has a text label, so the board does not rely on colour alone.
export default function SeasonGantt({ rows, today = new Date(), label = "Season board" }) {
  const range = seasonRange(rows, today);
  const ticks = monthTicks(range);
  const todayLeft = todayOffset(range, today);
  const todayText = `${today.getDate()} ${today.toLocaleString("en", { month: "short" })}`;
  return (
    <Box>
      <Box aria-hidden="true" sx={{ display: { xs: "none", sm: "grid" }, gridTemplateColumns: `${LABEL_WIDTH}px 1fr`, columnGap: 1, fontSize: 11, color: "text.secondary" }}>
        <span />
        <Box sx={{ position: "relative", height: 16 }}>
          {ticks.map((t) => (
            <Box key={t.key} component="span" sx={{ position: "absolute", left: `${t.left}%`, transform: t.left > 90 ? "translateX(-100%)" : "none" }}>
              {t.label}
            </Box>
          ))}
        </Box>
      </Box>
      <Box role="list" aria-label={label}>
        {rows.map((row) => (
          <GanttRow key={row.id} row={row} range={range} today={today} todayLeft={todayLeft} />
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
        Today {todayText}, marked by the vertical line
      </Typography>
    </Box>
  );
}
