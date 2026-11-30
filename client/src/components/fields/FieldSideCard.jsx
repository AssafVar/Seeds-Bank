import React from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import List from "@mui/material/List";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemText from "@mui/material/ListItemText";
import Typography from "@mui/material/Typography";
import MapOutlinedIcon from "@mui/icons-material/MapOutlined";
import { STATUS_CHIP_COLOR, statusLabel } from "../../libs/fieldStatus.js";
import { formatArea, hasMap, isContainerField, pluralSubFields } from "../../libs/fieldFormat.js";
import { nextEvent, nextEventText } from "../../libs/season.js";
import { formatMoney } from "./WorkLogFeed.jsx";

const PAD = 8;

// A small read-only outline of the boundary and the sub-fields, drawn from the
// local vertices (no map tiles). An image for assistive tech, with a text label.
export function FieldOutline({ field, subFields }) {
  const shapes = [field, ...subFields].map((f, i) => ({ id: f.id, parent: i === 0, points: (f.vertices || []).filter((v) => Number.isFinite(v.x) && Number.isFinite(v.y)) }));
  const all = shapes.flatMap((s) => s.points);
  if (all.length < 3) return null;
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const w = Math.max(...xs) - minX || 1;
  const h = Math.max(...ys) - minY || 1;
  const scale = (200 - 2 * PAD) / Math.max(w, h);
  const vbW = w * scale + 2 * PAD;
  const vbH = h * scale + 2 * PAD;
  const toPoints = (pts) => pts.map((p) => `${((p.x - minX) * scale + PAD).toFixed(1)},${((p.y - minY) * scale + PAD).toFixed(1)}`).join(" ");
  return (
    <Box
      component="svg"
      role="img"
      aria-label={`Outline of ${field.name} with ${pluralSubFields(subFields.length)}`}
      viewBox={`0 0 ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
      sx={{ width: "100%", height: "100%", display: "block", bgcolor: "action.hover" }}
    >
      {shapes
        .filter((s) => s.points.length >= 3)
        .map((s) => (
          <polygon
            key={s.id}
            points={toPoints(s.points)}
            fill={s.parent ? "none" : "currentColor"}
            fillOpacity={s.parent ? 0 : 0.2}
            stroke="currentColor"
            strokeWidth={s.parent ? 1.5 : 1}
            strokeDasharray={s.parent ? "5 4" : undefined}
            style={{ color: s.parent ? "var(--color-muted)" : "var(--color-primary)" }}
          />
        ))}
    </Box>
  );
}

// The right-hand column of the journal: outline card, sub-fields, season totals.
export default function FieldSideCard({ field, subFields, selectedSubId, onSelectSub, onOpenTab, totalHours, totalCost, today = new Date() }) {
  const container = isContainerField(field);
  const leaves = container ? subFields : [field];
  const next = nextEvent(leaves, today);
  const hasBoundary = (field.vertices || []).filter((v) => Number.isFinite(v.x) && Number.isFinite(v.y)).length >= 3;
  return (
    <Box sx={{ display: "grid", gap: 1.5, minWidth: 0 }}>
      <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper", overflow: "hidden" }}>
        {hasBoundary ? (
          <Box sx={{ height: { xs: 150, md: 190 } }}>
            <FieldOutline field={field} subFields={subFields} />
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, pt: 1.5 }}>
            No boundary drawn
          </Typography>
        )}
        <Box sx={{ p: 1.5, display: "flex", alignItems: "center", gap: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
            {[pluralSubFields(subFields.length), formatArea(field.area)].filter(Boolean).join(" · ")}
          </Typography>
          <Button startIcon={<MapOutlinedIcon />} onClick={() => onOpenTab("map")} variant="outlined" sx={{ minHeight: 44 }}>
            {hasMap(field) ? "Edit map" : "Edit layout"}
          </Button>
        </Box>
      </Box>

      {subFields.length > 0 && (
        <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}>
          <List dense disablePadding aria-label="Sub-fields">
            {subFields.map((f) => (
              <ListItem key={f.id} disablePadding>
                <ListItemButton
                  selected={f.id === selectedSubId}
                  aria-pressed={f.id === selectedSubId}
                  onClick={() => onSelectSub(f.id === selectedSubId ? null : f.id)}
                  sx={{ minHeight: 56 }}
                >
                  <ListItemText primary={f.name} secondary={`${f.variety || "Custom"} · ${f.totalCapacity ?? 0} plants`} primaryTypographyProps={{ fontWeight: 700, sx: { wordBreak: "break-word" } }} secondaryTypographyProps={{ sx: { wordBreak: "break-word" } }} />
                  <Chip label={statusLabel(f.status)} size="small" color={STATUS_CHIP_COLOR[f.status] || "default"} variant={f.status && f.status !== "planning" ? "filled" : "outlined"} />
                </ListItemButton>
              </ListItem>
            ))}
          </List>
        </Box>
      )}

      <Box component="dl" sx={{ m: 0, p: 1.5, display: "grid", gridTemplateColumns: "1fr auto", gap: 0.75, border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper" }}>
        <Typography component="dt" color="text.secondary">
          Hours logged
        </Typography>
        <Typography component="dd" sx={{ m: 0, fontWeight: 700 }}>
          {Number(totalHours.toFixed(2))}h
        </Typography>
        <Typography component="dt" color="text.secondary">
          Labour cost
        </Typography>
        <Typography component="dd" sx={{ m: 0, fontWeight: 700 }}>
          {formatMoney(totalCost)}
        </Typography>
        <Typography component="dt" color="text.secondary">
          Next
        </Typography>
        <Typography component="dd" sx={{ m: 0, fontWeight: 700, textAlign: "right" }}>
          {next ? nextEventText(next) : "Nothing dated"}
        </Typography>
      </Box>
    </Box>
  );
}
