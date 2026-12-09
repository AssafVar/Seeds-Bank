import React from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Skeleton from "@mui/material/Skeleton";
import Typography from "@mui/material/Typography";
import { alpha } from "@mui/material/styles";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import { lotsLabel } from "../../libs/seeds";

const cardSx = {
  flex: "none",
  minWidth: 148,
  minHeight: 44,
  p: 1.25,
  borderRadius: 2,
  border: 1,
  borderColor: "divider",
  textAlign: "left",
  display: "grid",
  gap: 0.25,
  alignContent: "start",
  bgcolor: (t) => alpha(t.palette.primary.main, 0.08),
};

// "Seed for next season". `strip`: { status: "loading" | "ready" | "failed", data, countLater, notHarvested }.
export default function SeedStrip({ strip, onFilter }) {
  if (strip.status === "failed") return null;
  if (strip.status === "loading") return <Skeleton variant="rounded" height={96} aria-hidden="true" />;
  const { data, countLater, notHarvested } = strip;
  const waiting = countLater + notHarvested;
  const waitingText = [countLater > 0 && `${lotsLabel(countLater)} to count`, notHarvested > 0 && `${notHarvested.toLocaleString()} not harvested`].filter(Boolean).join(", ");
  return (
    <Box component="section" aria-labelledby="seed-strip-title" sx={{ display: "grid", gap: 1 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1, flexWrap: "wrap" }}>
        <Typography id="seed-strip-title" component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>Seed for next season</Typography>
        {(data.totalLeft > 0 || data.groups.length > 0 || data.cannotSow) && <Typography sx={{ fontWeight: 700 }}>{`${data.partial ? "At least " : ""}${data.totalLeft.toLocaleString()} seeds left`}</Typography>}
      </Box>
      <Box sx={{ display: "flex", gap: 1, overflowX: { xs: "auto", sm: "visible" }, flexWrap: { xs: "nowrap", sm: "wrap" }, pb: { xs: 0.5, sm: 0 } }}>
        {data.groups.map((g) => (
          <ButtonBase key={g.label} onClick={() => onFilter("hasSeed")} sx={cardSx} aria-label={`${g.seeds.toLocaleString()} seeds. Becomes ${g.label}. ${lotsLabel(g.lots)} with seed. Show lots with seed`}>
            <Typography component="span" sx={{ fontSize: 24, fontWeight: 700, lineHeight: 1.1, fontVariantNumeric: "tabular-nums" }}>{g.seeds.toLocaleString()}</Typography>
            <Typography component="span" variant="body2">{`Becomes ${g.label}`}</Typography>
            <Typography component="span" variant="caption" color="text.secondary">{`${lotsLabel(g.lots)} with seed`}</Typography>
          </ButtonBase>
        ))}
        {data.cannotSow && (
          <ButtonBase onClick={() => onFilter("hasSeed")} sx={{ ...cardSx, bgcolor: "action.hover" }}>
            <Typography component="span" sx={{ fontSize: 24, fontWeight: 700, lineHeight: 1.1 }}>{data.cannotSow.seeds.toLocaleString()}</Typography>
            <Typography component="span" variant="body2" sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
              <ErrorOutlineIcon fontSize="small" aria-hidden="true" />
              Cannot be sown
            </Typography>
            <Typography component="span" variant="caption" color="text.secondary">A parent plant was removed.</Typography>
          </ButtonBase>
        )}
        {waiting > 0 && (
          <ButtonBase onClick={() => onFilter(countLater > 0 ? "countLater" : "notHarvested")} sx={{ ...cardSx, bgcolor: "action.hover" }}>
            <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}>Waiting</Typography>
            <Typography component="span" variant="caption" color="text.secondary">{waitingText}</Typography>
          </ButtonBase>
        )}
      </Box>
      {data.partial && <Typography variant="caption" color="text.secondary">Showing the 500 lots with the most seed. Filter the list below for the rest.</Typography>}
    </Box>
  );
}
