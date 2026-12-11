import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Paper from "@mui/material/Paper";
import Typography from "@mui/material/Typography";
import AddOutlinedIcon from "@mui/icons-material/AddOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import GrassOutlinedIcon from "@mui/icons-material/GrassOutlined";
import { parentLabel, shortDate } from "../../libs/seeds";
import RowMenu from "./RowMenu.jsx";
import StatusChip from "./StatusChip.jsx";

const n = (v) => (v ?? 0).toLocaleString();

function Tile({ label, value, primary }) {
  return (
    <Box sx={{ flex: 1, textAlign: "center", py: 0.5, borderRadius: 1.5, bgcolor: "action.hover", minWidth: 0 }}>
      <Typography sx={{ fontWeight: 700, fontSize: 18, fontVariantNumeric: "tabular-nums" }} color={primary ? "primary.main" : "text.primary"}>{value}</Typography>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
    </Box>
  );
}

// One seed lot, or a pollination with no lot yet, on a phone.
export default function SeedLotCard({ row, actions }) {
  const hasLot = row.lotId !== null && row.lotId !== undefined;
  const tag = parentLabel(row);
  const id = `lot-${row.pollinationId}-${row.lotId ?? "none"}`;
  const open = (el) => (hasLot ? actions.onEdit(row, el) : actions.onAdd(row, el));
  const dates = `Pollinated ${shortDate(row.pollinatedOn)} · ${row.harvestedOn ? `Harvested ${shortDate(row.harvestedOn)}` : "Not harvested"}`;
  return (
    <Paper component="li" variant="outlined" sx={{ borderRadius: 3, p: 1.5, listStyle: "none", minWidth: 0, display: "grid", gap: 1 }}>
      <Box component="article" aria-labelledby={`${id}-tag`} sx={{ display: "grid", gap: 1, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
          <Box sx={{ flex: 1, minWidth: 0, display: "grid", gap: 0.5 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
              <Typography id={`${id}-tag`} component="h3" variant="subtitle1" sx={{ fontWeight: 700, overflowWrap: "anywhere" }}>
                {tag}
                {row.isSelf && <Typography component="span" variant="caption" color="text.secondary">{" · selfed"}</Typography>}
                {!row.isSelf && row.father && <Typography component="span" variant="caption" color="text.secondary">{" · cross"}</Typography>}
              </Typography>
            </Box>
            <Box><StatusChip status={row.status} /></Box>
          </Box>
          <RowMenu row={row} tag={tag} actions={actions} />
        </Box>
        <Box
          role="button"
          tabIndex={0}
          aria-label={`${hasLot ? "Edit harvest" : "Add harvest"} for ${tag}`}
          onClick={(e) => open(e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              open(e.currentTarget);
            }
          }}
          sx={{ display: "grid", gap: 1, minWidth: 0, cursor: "pointer", borderRadius: 1, "&:focus-visible": { outline: 2, outlineStyle: "solid", outlineColor: "primary.main", outlineOffset: 2 } }}
        >
          <Typography variant="body2" color="text.secondary">{dates}</Typography>
          {row.seedCount !== null && row.seedCount !== undefined ? (
            <Box sx={{ display: "flex", gap: 1 }}>
              <Tile label="Seeds" value={n(row.seedCount)} />
              <Tile label="Sown" value={n(row.sownCount)} />
              <Tile label="Left" value={n(row.remaining)} primary />
            </Box>
          ) : (
            hasLot && <Typography variant="body2">Seed count not entered</Typography>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: "anywhere" }}>
            {row.becomes ? `Becomes ${row.becomes.label}` : "Becomes no line: a parent was removed"}
          </Typography>
          {hasLot && (
            <>
              <Typography variant="body2" color="text.secondary" title={row.storage || undefined} noWrap>{row.storage || "No storage place"}</Typography>
              {row.note && <Typography variant="body2" color="text.secondary" title={row.note} noWrap>{row.note}</Typography>}
            </>
          )}
        </Box>
        {row.status === "hasSeed" && row.remaining > 0 && row.becomes && (
          <Button variant="outlined" fullWidth startIcon={<GrassOutlinedIcon />} aria-label={`Sow ${tag}`} onClick={(e) => actions.onSow(row, e.currentTarget)} sx={{ minHeight: 44 }}>Sow</Button>
        )}
        {row.status === "notHarvested" && (
          <Button variant="outlined" fullWidth startIcon={<AddOutlinedIcon />} onClick={(e) => actions.onAdd(row, e.currentTarget)} sx={{ minHeight: 44 }}>Add harvest</Button>
        )}
        {row.status === "countLater" && (
          <Button variant="outlined" color="secondary" fullWidth startIcon={<EditOutlinedIcon />} onClick={(e) => actions.onEdit(row, e.currentTarget, true)} sx={{ minHeight: 44 }}>Enter count</Button>
        )}
      </Box>
    </Paper>
  );
}
