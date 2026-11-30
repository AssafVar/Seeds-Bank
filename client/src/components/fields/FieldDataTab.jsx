import React, { useEffect, useState } from "react";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import { getVegetableVarieties } from "../../services/serverCalls";
import { isContainerField } from "../../libs/fieldFormat.js";
import { statusLabel } from "../../libs/fieldStatus.js";
import { daysBetween, parseDateOnly, startOfDay } from "../../libs/season.js";
import FieldTimeline from "../projects/FieldTimeline.jsx";
import FieldDataForm from "./FieldDataForm.jsx";
import SeasonGantt from "./SeasonGantt.jsx";

const cardSx = { border: 1, borderColor: "divider", borderRadius: 1, bgcolor: "background.paper", p: 2, minWidth: 0 };

const toRow = (f, today) => {
  const harvest = parseDateOnly(f.harvestDate);
  return {
    id: f.id,
    label: f.name,
    sub: [statusLabel(f.status), f.variety].filter(Boolean).join(" · "),
    status: f.status || "planning",
    sowing: f.sowingDate,
    harvest: f.harvestDate,
    overdue: Boolean(harvest) && f.status !== "harvested" && daysBetween(harvest, startOfDay(today)) > 0,
  };
};

// "Season & data": a season bar per planted field, then the data form and the
// timeline of the selected sub-field (or of a standalone field).
export default function FieldDataTab({ userId, projectId, field, subFields, selectedSubId, onSelectSub, onOpenTab, replaceField, today = new Date() }) {
  const [varieties, setVarieties] = useState([]);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.resolve(getVegetableVarieties()).then((data) => live && Array.isArray(data) && setVarieties(data));
    return () => {
      live = false;
    };
  }, []);

  const container = isContainerField(field);
  const leaves = container ? subFields : [field];
  if (container && subFields.length === 0) {
    return (
      <Box sx={{ ...cardSx, textAlign: "center", py: 4 }}>
        <Typography fontWeight={700}>No sub-fields yet</Typography>
        <Typography color="text.secondary" sx={{ mb: 1.5 }}>
          Season dates and data belong to the sub-fields. Divide the boundary on the map to add them.
        </Typography>
        <Button variant="contained" onClick={() => onOpenTab("map")} sx={{ minHeight: 44 }}>
          Open the map
        </Button>
      </Box>
    );
  }

  const target = leaves.find((f) => f.id === selectedSubId) || leaves[0];
  return (
    <Box sx={{ display: "grid", gap: 1.5, maxWidth: 720 }}>
      <Box sx={cardSx}>
        <Typography variant="h2" component="h2" sx={{ mb: 1 }}>
          Season
        </Typography>
        <SeasonGantt rows={leaves.map((f) => ({ ...toRow(f, today), to: undefined }))} today={today} />
      </Box>
      <Box sx={cardSx}>
        {container && (
          <Box role="group" aria-label="Sub-field" sx={{ display: "flex", gap: 0.75, overflowX: "auto", pb: 1.5 }}>
            {leaves.map((f) => (
              <Chip
                key={f.id}
                label={f.name}
                clickable
                aria-pressed={f.id === target.id}
                color={f.id === target.id ? "primary" : "default"}
                variant={f.id === target.id ? "filled" : "outlined"}
                disabled={dirty && f.id !== target.id}
                onClick={() => onSelectSub(f.id)}
                sx={{ minHeight: 44, maxWidth: 200 }}
              />
            ))}
          </Box>
        )}
        {dirty && (
          <Typography variant="caption" color="text.secondary" role="status" sx={{ display: "block", mb: 1 }}>
            Save your changes to switch to another sub-field.
          </Typography>
        )}
        <Typography variant="h2" component="h2" sx={{ mb: 1.5, wordBreak: "break-word" }}>
          {target.name}
        </Typography>
        <FieldDataForm key={target.id} userId={userId} projectId={projectId} field={target} varieties={varieties} onSaved={replaceField} onDirtyChange={setDirty} />
      </Box>
      <Box sx={{ ...cardSx, p: 0 }}>
        <FieldTimeline
          status={target.status}
          sowingDate={target.sowingDate}
          harvestDate={target.harvestDate}
          variety={target.variety}
          areaM2={target.area}
          totalCapacity={target.totalCapacity}
          varieties={varieties}
        />
      </Box>
    </Box>
  );
}
