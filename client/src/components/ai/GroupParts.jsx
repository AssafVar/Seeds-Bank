import React from "react";
import Box from "@mui/material/Box";
import Chip from "@mui/material/Chip";
import Typography from "@mui/material/Typography";
import AddIcon from "@mui/icons-material/Add";
import CheckIcon from "@mui/icons-material/Check";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { DECISIONS, decisionLabel } from "../../libs/selection";
import { decisionTone, srOnlySx } from "../../styles/selectionStyle";
import { focusRing } from "../../styles/offlineStyle";
import PhotoThumb from "../photos/PhotoThumb.jsx";
import { DECISION_ICONS } from "../selection/decisionMeta.jsx";

// Small pieces shared by the group cards, the table and the open group.

// "3 keep, 1 discard" as chips, or "No decisions yet".
export function DecisionCounts({ counts }) {
  const made = DECISIONS.filter((d) => (counts?.[d] ?? 0) > 0);
  if (made.length === 0) return <Typography component="span" variant="body2" color="text.secondary">No decisions yet</Typography>;
  return (
    <Box component="span" sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
      {made.map((d) => (
        <Chip
          key={d}
          component="span"
          size="small"
          icon={DECISION_ICONS[d]}
          label={`${counts[d]} ${decisionLabel(d).toLowerCase()}`}
          sx={(theme) => {
            const tone = decisionTone(theme, d);
            return { bgcolor: tone.bg, color: tone.fg, fontWeight: 700, "& .MuiChip-icon": { color: "inherit" } };
          }}
        />
      ))}
    </Box>
  );
}

// The first photos of a group. Decoration: the card's text says what the group is.
export function GroupPhotos({ userId, projectId, photoIds, plantCount, max = 5 }) {
  const shown = (photoIds ?? []).slice(0, max);
  if (shown.length === 0) return <Typography component="span" variant="body2" color="text.secondary">No photos</Typography>;
  const more = plantCount - shown.length;
  return (
    <Box component="span" aria-hidden="true" sx={{ display: "flex", gap: 0.75, alignItems: "center", overflow: "hidden" }}>
      {shown.map((id) => (
        <PhotoThumb key={id} userId={userId} projectId={projectId} photoId={id} size={52} radius={1} alt="" />
      ))}
      {more > 0 && <Typography component="span" variant="body2" color="text.secondary">+{more}</Typography>}
    </Box>
  );
}

export function LessReliable() {
  return (
    <>
      <WarningAmberIcon aria-hidden="true" sx={{ fontSize: 16 }} />
      <Box component="span" sx={srOnlySx}>, less reliable</Box>
    </>
  );
}

// "Group plants by": one switch per trait.
export function TraitToggles({ traits, chosenIds, onToggle }) {
  const anyLess = traits.some((t) => t.lessReliable);
  return (
    <Box sx={{ display: "grid", gap: 1 }}>
      <Typography id="group-by-label" variant="body2" color="text.secondary">Group plants by</Typography>
      <Box role="group" aria-labelledby="group-by-label" sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
        {traits.map((t) => {
          const on = chosenIds.includes(t.id);
          return (
            <Chip
              key={t.id}
              component="button"
              type="button"
              clickable
              aria-pressed={on}
              onClick={() => onToggle(t.id)}
              color={on ? "primary" : "default"}
              variant={on ? "filled" : "outlined"}
              icon={on ? <CheckIcon /> : <AddIcon />}
              label={
                <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                  {t.name}
                  {t.lessReliable && <LessReliable />}
                </Box>
              }
              sx={{ minHeight: 44, borderRadius: 22, maxWidth: "100%", ...focusRing }}
            />
          );
        })}
      </Box>
      {anyLess && (
        <Typography variant="body2" color="text.secondary">
          <WarningAmberIcon aria-hidden="true" sx={{ fontSize: 16, verticalAlign: "text-bottom" }} /> Leaf and whole-plant traits are less reliable, so they start switched off. Turn them on to try.
        </Typography>
      )}
    </Box>
  );
}
